import { useLayoutEffect, useRef } from "preact/hooks";

import { SettingsHint } from "../../../components/SettingsHint/SettingsHint";
import { useSettingsEnvironment } from "../../../hooks/useSettingsEnvironment";

import styles from "./CustomImageSettings.module.css";
import { messageScrollShift } from "./messageScrollShift";

// A wallpaper result, inside the field whose action was used. While the focus is in that field, the panel
// scrolls just enough to show it; a result that arrives later never moves a user who is elsewhere.
export const ResultMessage = ({ text }: { text: string }) => {
  const node = useRef<HTMLDivElement>(null);
  const { categoryScroll } = useSettingsEnvironment();
  useLayoutEffect(() => {
    const element = node.current;
    const scroll = categoryScroll?.current;
    const focused = element?.ownerDocument.activeElement;
    if (element && scroll && focused && element.closest("[data-settings-field]")?.contains(focused)) {
      scroll.scrollTop += messageScrollShift(
        scroll.getBoundingClientRect(),
        element.getBoundingClientRect(),
        focused.getBoundingClientRect(),
      );
    }
  }, [categoryScroll, text]);
  return (
    <div ref={node}>
      <SettingsHint class={styles.status} role="status">
        {text}
      </SettingsHint>
    </div>
  );
};
