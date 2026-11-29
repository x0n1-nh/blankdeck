"""Static file server for the browser tests: python3 tests/helpers/static_server.py PORT DIRECTORY.

Python's http.server queues only five waiting connections. A page that loads many files at once then had some
of them reset (seen on macOS as net::ERR_CONNECTION_RESET), and the launcher never started.
"""

import functools
import http.server
import sys


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port, directory = int(sys.argv[1]), sys.argv[2]
    with Server(("127.0.0.1", port), functools.partial(Handler, directory=directory)) as server:
        server.serve_forever()
