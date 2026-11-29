// Q65B fork: crash guard for animated wallpapers. The launcher is the TV's home screen, so a video that stops
// it must not be started again at every launch. The file in trial is recorded before it starts and the record
// is cleared once it has played or been released normally. The record is a file in the app's private folder:
// the TV's file system has it as soon as the call returns, while the browser engine writes its own storage to
// disk some time later, too late for a crash.

export const VIDEO_TRIAL_FILE = "wgt-private/video-trial";
// Written when no file is in trial, so that the record is never read from an empty file.
export const NO_VIDEO_TRIAL = "none";
// Asks a shown video to start over, after the user chose to try it again.
export const VIDEO_RETRY_EVENT = "aerotizen:video-retry";

interface RecordFile {
  close(): void;
  readString(): string;
  writeString(text: string): void;
}
export interface VideoTrialHost {
  readonly tizen?: {
    readonly filesystem?: {
      openFile?(path: string, mode: "r" | "w"): RecordFile;
      pathExists?(path: string): boolean;
    };
  } | null;
}

// `context` is the launcher's window, whose `tizen` object holds the TV's file functions.
export const videoTrial = (context: object) => {
  const host = context as VideoTrialHost;
  const open = <Result>(mode: "r" | "w", action: (file: RecordFile) => Result): Result => {
    const file = host.tizen?.filesystem?.openFile?.(VIDEO_TRIAL_FILE, mode);
    if (!file) {
      throw new Error("no file system");
    }
    try {
      return action(file);
    } finally {
      file.close();
    }
  };
  // The recorded file, "" or NO_VIDEO_TRIAL when none is, or null when that cannot be known.
  const recorded = (): string | null => {
    try {
      const exists = host.tizen?.filesystem?.pathExists?.(VIDEO_TRIAL_FILE);
      if (exists === undefined) {
        return null;
      }
      return exists ? open("r", (file) => file.readString()) : "";
    } catch {
      return null;
    }
  };
  const write = (text: string) => {
    try {
      open("w", (file) => file.writeString(text));
      return true;
    } catch {
      return false;
    }
  };
  return {
    // A record that cannot be read blocks every video.
    blocked(uri: string) {
      const current = recorded();
      return current === null || current === uri;
    },
    // True only when the record reads back: without it the video is not started.
    begin: (uri: string) => write(uri) && recorded() === uri,
    // If clearing fails, the record stays and only makes the guard more careful.
    end(uri: string) {
      if (recorded() === uri) {
        write(NO_VIDEO_TRIAL);
      }
    },
    // The user's own choice: whatever was recorded is tried afresh.
    reset() {
      write(NO_VIDEO_TRIAL);
    },
  };
};
