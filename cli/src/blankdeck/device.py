"""Own one TV connection."""

import hashlib
import os
import threading
import time
from pathlib import Path

from blankdeck import diagnostics, private_files, remote
from blankdeck.sdb import PORT, Sdb, SdbError


class DeviceSessionError(SdbError):
    pass


class DeviceSession:
    """Serialize BlankDeck access to a TV across threads and CLI processes.

    A session holds its host lock until close. Other SDK tools do not honor this lock.
    """

    def __init__(
        self,
        host,
        port=PORT,
        timeout=15,
        *,
        lock_dir=None,
        source_address=None,
        direct=False,
    ):
        self.host, self.port, self.timeout = host, port, timeout
        self.lock_dir = Path(lock_dir) if lock_dir is not None else Path(remote.CONFIG_DIR) / "sessions"
        self._mutex = threading.RLock()
        self._lock_file = None
        self._connection = None
        self.source_address, self.direct = source_address, direct

    def _new_connection(self):
        options = {"source_address": self.source_address} if self.source_address else {}
        return Sdb(self.host, port=self.port, timeout=self.timeout, **options)

    def _acquire(self):
        if self._lock_file is not None:
            return
        if self.lock_dir == Path(remote.CONFIG_DIR) / "sessions":
            private_files.ensure_private_dir(remote.CONFIG_DIR)
        private_files.ensure_private_dir(self.lock_dir)
        key = hashlib.sha256(f"{self.host.lower()}:{self.port}".encode()).hexdigest()
        lock_path = self.lock_dir / f"{key}.lock"
        handle = os.fdopen(os.open(lock_path, os.O_RDWR | os.O_CREAT, private_files.PRIVATE_FILE_MODE), "a+b")
        private_files.restrict_private_file(lock_path)
        try:
            if os.name == "nt":
                import msvcrt

                handle.seek(0, os.SEEK_END)
                if handle.tell() == 0:
                    handle.write(b"\0")
                    handle.flush()
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            handle.close()
            raise DeviceSessionError(
                f"Another BlankDeck session owns {self.host}:{self.port}; close it and retry."
            ) from exc
        self._lock_file = handle

    def connect(self):
        with self._mutex:
            if self._connection is not None:
                return self
            self._acquire()
            try:
                self._connection = self._new_connection()
                self._connection.connect()
            except BaseException:
                self.close()
                raise
            return self

    def close(self):
        with self._mutex:
            try:
                if self._connection is not None:
                    self._connection.close()
            finally:
                self._connection = None
                if self._lock_file is not None:
                    # Closing releases the OS lock. Keep the inode so waiting
                    # processes can never acquire locks on different files.
                    self._lock_file.close()
                    self._lock_file = None

    def __enter__(self):
        return self.connect()

    def __exit__(self, *exc):
        self.close()

    def _require_connection(self):
        if self._connection is None:
            raise DeviceSessionError("No direct TV connection is active.")
        return self._connection

    @property
    def banner(self):
        with self._mutex:
            return self._require_connection().banner

    def _call(self, method, *args):
        with self._mutex:
            started = time.monotonic()
            try:
                result = getattr(self._require_connection(), method)(*args)
            except BaseException as error:
                diagnostics.event(
                    "device.operation",
                    method=method,
                    error_type=type(error).__name__,
                    duration_ms=round((time.monotonic() - started) * 1000),
                )
                raise
            diagnostics.event(
                "device.operation", method=method, duration_ms=round((time.monotonic() - started) * 1000)
            )
            return result

    def capability(self):
        return self._call("capability")

    def duid(self):
        return self._call("duid")

    def applist(self):
        return self._call("applist")

    def shell(self, command):
        return self._call("shell", command)

    def shell_bounded(self, command, timeout=30, max_output=131072):
        return self._call("shell_bounded", command, timeout, max_output)

    def push(self, data, path):
        return self._call("push", data, path)

    def pull(self, path):
        return self._call("pull", path)

    def install(self, app_id, data, tool_path):
        return self._call("install", app_id, data, tool_path)

    def uninstall(self, app_id):
        return self._call("uninstall", app_id)

    def launch(self, app_id):
        return self._call("launch", app_id)

    def debug_launch(self, app_id):
        return self._call("debug_launch", app_id)

    def tcp_request(self, port, request, timeout=5, max_output=262144):
        return self._call("tcp_request", port, request, timeout, max_output)

    def forward(self, local_port, remote_port):
        return self._call("forward", local_port, remote_port)
