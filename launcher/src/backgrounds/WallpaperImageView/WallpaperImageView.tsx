// Q65B fork: a personal wallpaper from the app's private folder (file:// URI), drawn behind the UI.
import type { WallpaperImage } from "../../contracts/backgrounds";

import styles from "./WallpaperImageView.module.css";

const SIZE = { cover: "cover", contain: "contain", fill: "100% 100%", center: "auto" } as const;

export const WallpaperImageView = ({ image }: { image: WallpaperImage }) => (
  <div
    class={styles.image}
    data-wallpaper-image
    data-fit={image.fit}
    style={{
      backgroundImage: "url(" + JSON.stringify(image.uri) + ")",
      backgroundSize: SIZE[image.fit],
      filter: "brightness(" + image.brightness / 100 + ")" + (image.blur ? " blur(" + image.blur + "px)" : ""),
    }}
  />
);
