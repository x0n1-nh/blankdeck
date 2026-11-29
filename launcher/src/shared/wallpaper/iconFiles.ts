// Q65B fork: custom app icons, stored beside the wallpapers in the app's private folder.
import { imageDimensions, imageProblem, type ImageType } from "./wallpaperFiles";

export const ICON_LIMITS = {
  // Icons are decoded and kept for every card that shows them, so they stay small.
  MAX_BYTES: 1024 * 1024,
  MAX_SIDE_PIXELS: 1024,
  MAX_CUSTOM: 100,
} as const;

export const ICON_NAME = /^icon-([0-9]{1,16})\.(jpg|png)$/;
export const OWN_ICON_FILE = /^icon-[0-9]{1,16}\.(jpg|png)(\.part)?$/;
export const ICON_EXTENSION = /\.(jpe?g|png)$/i;
export const iconFileName = (type: ImageType, now: number) => "icon-" + Math.floor(now) + "." + type;

// Why this picture must not become an icon, or null. `bytes` is at least the start of the file.
export const iconProblem = (bytes: ArrayLike<number>, type: ImageType, size: number): string | null => {
  if (!(size > 0 && size <= ICON_LIMITS.MAX_BYTES)) {
    return "size";
  }
  const dimensions = imageDimensions(bytes, type);
  if (dimensions && Math.max(dimensions.width, dimensions.height) > ICON_LIMITS.MAX_SIDE_PIXELS) {
    return "image resolution too large";
  }
  return imageProblem(bytes, type);
};
