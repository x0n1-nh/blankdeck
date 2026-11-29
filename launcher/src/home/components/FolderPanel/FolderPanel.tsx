// Q65B fork: an open dock folder over Home. Its tiles are not Home rows: the panel keeps its own focus and only
// Back closes it, so focus returns to the folder card.
import { flushSync } from "preact/compat";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import { visibleDockEntries } from "../../../shared/dock/dockEntries";
import { findFolder } from "../../../shared/dock/folders";
import { useStore, useStoreSelector } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { useInputScope } from "../../../shared/input/useInputScope";
import { focusControl } from "../../../shared/navigation/focusControl";
import type { HomeEnvironment } from "../../types";

import styles from "./FolderPanel.module.css";
import { FolderTile } from "./FolderTile";

export const FOLDER_PANEL_COLUMNS = 5;
// Rows that fit the panel on a 1080-line screen; more rows scroll, keeping one row above the focus in view.
export const FOLDER_PANEL_ROWS = 3;

export const firstShownRow = (index: number, count: number) => {
  const rows = Math.ceil(count / FOLDER_PANEL_COLUMNS);
  const row = Math.floor(index / FOLDER_PANEL_COLUMNS);
  return Math.max(0, Math.min(row - 1, rows - FOLDER_PANEL_ROWS));
};

// The next tile index for a remote direction in a grid of `count` tiles; arrows stop at the edges.
export const moveInGrid = (index: number, count: number, direction: "left" | "right" | "up" | "down") => {
  const column = index % FOLDER_PANEL_COLUMNS;
  if (direction === "left") {
    return column > 0 ? index - 1 : index;
  }
  if (direction === "right") {
    return column < FOLDER_PANEL_COLUMNS - 1 && index + 1 < count ? index + 1 : index;
  }
  if (direction === "up") {
    return index >= FOLDER_PANEL_COLUMNS ? index - FOLDER_PANEL_COLUMNS : index;
  }
  const lastRow = Math.floor((count - 1) / FOLDER_PANEL_COLUMNS);
  if (Math.floor(index / FOLDER_PANEL_COLUMNS) >= lastRow) {
    return index;
  }
  return Math.min(count - 1, index + FOLDER_PANEL_COLUMNS);
};

export const FolderPanel = ({ env }: { env: HomeEnvironment }) => {
  const { t } = useTranslation();
  const open = useStoreSelector(env.state, (state) => state.folder);
  const active = useStoreSelector(env.state, (state) => state.active);
  // The entry menu takes focus while open; the panel takes it back when the menu closes.
  const menuOpen = useStoreSelector(env.state, (state) => state.menu !== null);
  const moving = useStoreSelector(env.state, (state) => state.folderMoving);
  const settings = useStore(env.settings);
  const { apps, ready } = useStore(env.inventory);
  const panel = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  // OK opens the entry on release; held for the long-press time it opens the entry's menu instead.
  const press = useRef<number | undefined>(undefined);
  const cancelPress = () => {
    window.clearTimeout(press.current);
    press.current = undefined;
  };
  const folder = open ? findFolder(settings.folders, open.id) : null;
  const items = folder
    ? visibleDockEntries(
        env.runtime.config,
        folder.items,
        settings,
        (id) => !ready || apps.some((app) => app.id === id),
      )
    : [];
  // The focus stays on the entry being moved.
  const movingAt = moving ? items.indexOf(moving) : -1;
  const selected = movingAt >= 0 ? movingAt : Math.max(0, Math.min(items.length - 1, index));
  useInputScope({
    modal: true,
    subscribe: env.state.subscribe,
    isActive: () => {
      const current = env.state.getSnapshot();
      // The entry menu takes the remote while it is open over the folder.
      return current.active && current.folder !== null && current.menu === null;
    },
    onCancel: cancelPress,
    handle({ action, phase }) {
      const id = items[selected];
      if (action === "confirm" && phase === "up") {
        if (press.current === undefined) {
          return "native";
        }
        cancelPress();
        if (id) {
          env.closeFolder();
          env.launchEntry(id);
        }
        return "handled";
      }
      if (phase === "up") {
        return "native";
      }
      const isMoving = env.state.getSnapshot().folderMoving !== null;
      if (isMoving && (action === "back" || action === "confirm")) {
        // OK or Back keeps the new place; the folder stays open.
        cancelPress();
        setIndex(selected);
        env.endFolderMove();
      } else if (action === "back") {
        env.closeFolder();
      } else if (action === "confirm") {
        cancelPress();
        press.current = window.setTimeout(() => {
          press.current = undefined;
          if (id) {
            env.openFolderEntryMenu(id);
          }
        }, env.runtime.config.LONG_PRESS_MS);
      } else if (action === "up" || action === "down" || action === "left" || action === "right") {
        const rtl = document.documentElement.dir === "rtl";
        cancelPress();
        const flipped = { left: "right", right: "left", up: "up", down: "down" } as const;
        const direction = rtl ? flipped[action] : action;
        const next = moveInGrid(selected, items.length, direction);
        flushSync(() => {
          if (isMoving && items[next]) {
            env.moveFolderItem(items[next]);
          }
          setIndex(next);
        });
      } else {
        return "native";
      }
      return "handled";
    },
  });
  useLayoutEffect(() => {
    setIndex(0);
  }, [open?.id]);
  useEffect(() => () => window.clearTimeout(press.current), []);
  useLayoutEffect(() => {
    if (open && active && !menuOpen) {
      focusControl(panel.current);
    }
  }, [open, active, menuOpen]);
  if (!open || !folder) {
    return null;
  }
  const title = folder.name || t("folders.untitled");
  return (
    <>
      <div class={styles.backdrop} aria-hidden="true" onClick={env.closeFolder} />
      <div
        ref={panel}
        class={styles.panel}
        role="dialog"
        aria-label={title}
        tabIndex={-1}
        data-folder-panel
        style={{ "--folder-columns": Math.max(1, Math.min(FOLDER_PANEL_COLUMNS, items.length)) }}
      >
        <h2 class={styles.title} dir="auto">
          {title}
        </h2>
        {items.length ? (
          <div class={styles.window}>
            <div
              class={styles.grid}
              data-folder-grid
              style={{ "--folder-row-offset": firstShownRow(selected, items.length) }}
            >
              {items.map((id, position) => (
                <FolderTile
                  key={id}
                  env={env}
                  id={id}
                  focused={position === selected}
                  moving={id === moving}
                  onSelect={() => {
                    if (moving) {
                      return;
                    }
                    env.closeFolder();
                    env.launchEntry(id);
                  }}
                />
              ))}
            </div>
          </div>
        ) : (
          <p class={styles.empty}>{t("folders.empty")}</p>
        )}
        {moving ? (
          <p class={styles.hint} role="status">
            {t("home.moveInstructions")}
          </p>
        ) : null}
      </div>
    </>
  );
};
