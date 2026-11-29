// Q65B fork: one temporary phone/computer page of the on-TV service, as a Settings pane uses it. The page is
// followed until what it received is taken or it closes, and it is closed when the pane is left.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type {
  WallpaperAction,
  WallpaperPlatform,
  WallpaperServiceState,
} from "../../platform/tizen/createWallpaperPlatform";

const POLL_MS = 2000;

interface Options<Kind extends string> {
  // Called when the page closed, or was replaced, without delivering anything.
  onClosed(kind: Kind): void;
  // Called when the service did not open a page.
  onFailed(kind: Kind): void;
  // Called when the pane is left.
  onLeave(): void;
  shown: boolean;
  // What to do with a delivery for this request, or null while there is none. The page is closed first.
  take(kind: Kind, state: WallpaperServiceState, request: number): (() => void) | null;
  wallpaper: WallpaperPlatform;
}

export const useServiceTransfer = <Kind extends string>(options: Options<Kind>) => {
  const { wallpaper, shown } = options;
  const latest = useRef(options);
  latest.current = options;
  const [transfer, setTransfer] = useState<Kind | null>(null);
  const [state, setState] = useState<WallpaperServiceState | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  // The number of the transfer started here. A ref, so that replies arriving before the next render see it.
  const wanted = useRef<number | null>(null);
  // Counts starts, cancels and departures: a reply to an earlier one must not be used.
  const attempt = useRef(0);

  const forget = useCallback(() => {
    attempt.current += 1;
    wanted.current = null;
    setTransfer(null);
    setState(null);
  }, []);
  const stop = useCallback(() => {
    forget();
    wallpaper.call("import/stop", {}, () => undefined);
  }, [forget, wallpaper]);

  const start = (kind: Kind, action: WallpaperAction, body?: string) => {
    forget();
    setTransfer(kind);
    const mine = attempt.current;
    wallpaper.address(setAddress);
    wallpaper.call(
      action,
      {},
      (value) => {
        if (attempt.current !== mine) {
          // Cancelled or left before the reply: the page may have opened after the request to close it.
          if (wanted.current === null) {
            wallpaper.call("import/stop", {}, () => undefined);
          }
          return;
        }
        if (!value?.import) {
          setTransfer(null);
          latest.current.onFailed(kind);
          return;
        }
        wanted.current = value.import.request;
        setState(value);
      },
      body,
    );
  };

  const request = state?.import?.request;
  // Follow the open page until something arrives or the page closes.
  useEffect(() => {
    if (!transfer || request === undefined) {
      return;
    }
    const mine = attempt.current;
    let timer: number | undefined;
    const poll = () => {
      wallpaper.call("state", {}, (next) => {
        if (attempt.current !== mine) {
          return;
        }
        const delivery = next ? latest.current.take(transfer, next, request) : null;
        if (delivery) {
          // Also clears what the service keeps in memory.
          stop();
          delivery();
          return;
        }
        if (next && next.import?.request !== wanted.current) {
          // Also closes a page that a late reply to an earlier choice may have opened in its place.
          stop();
          latest.current.onClosed(transfer);
          return;
        }
        // No answer is not an end: the page may still be open.
        timer = window.setTimeout(poll, POLL_MS);
      });
    };
    timer = window.setTimeout(poll, POLL_MS);
    return () => window.clearTimeout(timer);
  }, [transfer, request, wallpaper, stop]);

  // Leaving the pane closes its page.
  useEffect(() => {
    if (!shown) {
      return;
    }
    return () => {
      const open = wanted.current !== null;
      attempt.current += 1;
      wanted.current = null;
      if (open) {
        wallpaper.call("import/stop", {}, () => undefined);
      }
      setTransfer(null);
      setState(null);
      latest.current.onLeave();
    };
  }, [shown, wallpaper]);

  return { transfer, state, address, start, stop };
};
