// Q65B fork: an animated wallpaper: a muted, looping video from the app's private folder, behind the UI.
// The element holds the TV's video decoder only while it has a source, so the source is removed whenever the
// launcher is hidden or the background leaves the screen. Without a picture, the black base shows.
import { useEffect, useRef } from "preact/hooks";

import type { WallpaperImage } from "../../contracts/backgrounds";
import { VIDEO_RETRY_EVENT, videoTrial } from "../../shared/wallpaper/videoTrial";

import styles from "./WallpaperVideoView.module.css";

// Playing this long without trouble ends the trial.
export const VIDEO_SETTLED_MS = 5000;
// A video that fails, or does not start playing in time, is tried again after these waits. The TV can refuse it for a
// moment, for example right after another app used the video decoder (seen on the Q65B after YouTube).
export const VIDEO_START_TIMEOUT_MS = 10000;
export const VIDEO_RETRY_DELAYS_MS: readonly number[] = [1000, 3000, 8000];
const FIT = { cover: "cover", contain: "contain", fill: "fill", center: "none" } as const;
const PERCENT = 100;

export const WallpaperVideoView = ({ image }: { image: WallpaperImage }) => {
  const element = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = element.current;
    if (!video) {
      return;
    }
    const document = video.ownerDocument;
    const trial = videoTrial(window);
    let timer: number | undefined;
    let startTimer: number | undefined;
    let retryTimer: number | undefined;
    // Retries used since the launcher was last shown or the user asked to play again.
    let retries = 0;
    // Set from the moment the trial is recorded until the video is released.
    let starting = false;
    // Hidden by opacity: a video taken out of the layout may never report that it plays.
    const reveal = (visible: boolean) => {
      video.style.opacity = visible ? "1" : "0";
    };
    const release = () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(timer);
      timer = undefined;
      reveal(false);
      if (video.getAttribute("src")) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      if (starting) {
        starting = false;
        trial.end(image.uri);
      }
    };
    const forgetRetries = () => {
      window.clearTimeout(retryTimer);
      retries = 0;
    };
    const playing = () => {
      reveal(true);
      window.clearTimeout(startTimer);
      window.clearTimeout(timer);
      // Playing does not give retries back: a video that keeps failing later on must also stop being retried.
      timer = window.setTimeout(() => trial.end(image.uri), VIDEO_SETTLED_MS);
    };
    const start = () => {
      // The launcher stopped while a blocked file was starting: it is not tried again until the user asks.
      if (document.hidden || starting || trial.blocked(image.uri)) {
        return;
      }
      // Without a record that survives a crash, the video is not started.
      if (!trial.begin(image.uri)) {
        return;
      }
      starting = true;
      window.clearTimeout(retryTimer);
      startTimer = window.setTimeout(failed, VIDEO_START_TIMEOUT_MS);
      video.muted = true;
      video.src = image.uri;
      const played = video.play() as Promise<void> | undefined;
      // A refusal also arrives when the source is removed first; only a current one counts.
      played?.catch(() => {
        if (video.getAttribute("src") && video.paused) {
          failed();
        }
      });
    };
    function failed() {
      if (!starting) {
        return;
      }
      release();
      const delay = VIDEO_RETRY_DELAYS_MS[retries];
      if (delay !== undefined) {
        retries += 1;
        retryTimer = window.setTimeout(start, delay);
      }
    }
    const retry = () => {
      forgetRetries();
      release();
      start();
    };
    // The launcher is in front again: a video that is not starting or playing gets a fresh set of tries.
    const resume = () => {
      if (!starting) {
        forgetRetries();
        start();
      }
    };
    const visibility = () => {
      if (document.hidden) {
        forgetRetries();
        release();
      } else {
        resume();
      }
    };
    video.addEventListener("playing", playing);
    video.addEventListener("error", failed);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("focus", resume);
    window.addEventListener(VIDEO_RETRY_EVENT, retry);
    reveal(false);
    start();
    return () => {
      video.removeEventListener("playing", playing);
      video.removeEventListener("error", failed);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("focus", resume);
      window.removeEventListener(VIDEO_RETRY_EVENT, retry);
      forgetRetries();
      release();
    };
  }, [image.uri]);
  return (
    <div class={styles.layer} data-wallpaper-video data-fit={image.fit}>
      <video ref={element} class={styles.video} style={{ objectFit: FIT[image.fit] }} loop muted playsInline />
      {/* A dark sheet instead of a filter, which would make every frame go through the page's graphics. */}
      <div class={styles.shade} style={{ opacity: (PERCENT - image.brightness) / PERCENT }} />
    </div>
  );
};
