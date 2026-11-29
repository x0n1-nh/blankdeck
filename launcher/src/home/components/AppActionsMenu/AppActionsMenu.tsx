import {
  EyeOff,
  Folder,
  FolderInput,
  FolderOutput,
  FolderPen,
  FolderPlus,
  ImagePlus,
  Move,
  SquareMinus,
  SquarePlus,
} from "lucide-preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { useStoreSelector } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { Icon } from "../../../shared/icons/Icon/Icon";
import type { HomeEnvironment, HomeMenuChoice } from "../../types";

import styles from "./AppActionsMenu.module.css";
import { useAppActionsMenuInput } from "./useAppActionsMenuInput";
const MENU_ITEM_STEP_PX = 64;
const MENU_ITEM_ID_PREFIX = "home-menu:";
// Q65B fork: a long folder list scrolls; this many choices fit a 1080-line screen with its margins.
export const MENU_VISIBLE_ITEMS = 12;
const MENU_EDGE_PX = 24;
const MENU_WIDTH_PX = 382;
const ACTION_ICONS = {
  add: SquarePlus,
  move: Move,
  remove: SquareMinus,
  hide: EyeOff,
  toFolder: FolderInput,
  outOfFolder: FolderOutput,
  newFolder: FolderPlus,
  intoFolder: Folder,
  rename: FolderPen,
  icon: ImagePlus,
} as const;

// The first choice shown, keeping one choice below the focus in view while more follow.
export const firstShownChoice = (index: number, count: number) =>
  Math.max(0, Math.min(index - MENU_VISIBLE_ITEMS + 2, count - MENU_VISIBLE_ITEMS));

const choiceKey = (choice: HomeMenuChoice) => (choice.folder ? "folder-" + choice.folder.id : choice.action);

export const AppActionsMenu = ({ env }: { env: HomeEnvironment }) => {
  const { t } = useTranslation();
  const menu = useStoreSelector(env.state, (state) => state.menu);
  const panel = useRef<HTMLDivElement>(null);
  const choices = env.menuChoices();
  const selected = useAppActionsMenuInput(env, menu, panel, choices.length);
  const [position, setPosition] = useState({ left: "0px", top: "0px" });
  useLayoutEffect(() => {
    const element = panel.current;
    if (!menu || !element) {
      return;
    }
    const width = Math.min(MENU_WIDTH_PX, window.innerWidth - 2 * MENU_EDGE_PX);
    // An entry inside an open folder has no dock card: the menu opens in the middle, over the folder.
    const origin = menu.folder ? null : env.nodes.get("app:" + menu.id);
    if (!origin) {
      setPosition({
        left: Math.max(MENU_EDGE_PX, (window.innerWidth - width) / 2) + "px",
        top: Math.max(MENU_EDGE_PX, (window.innerHeight - element.offsetHeight) / 2) + "px",
      });
      return;
    }
    const rect = origin.getBoundingClientRect();
    const left = rect.right + 20 + width > window.innerWidth - MENU_EDGE_PX ? rect.left - width - 20 : rect.right + 20;
    setPosition({
      left: Math.max(MENU_EDGE_PX, Math.min(window.innerWidth - width - MENU_EDGE_PX, left)) + "px",
      top:
        Math.max(MENU_EDGE_PX, Math.min(window.innerHeight - element.offsetHeight - MENU_EDGE_PX, rect.top + 10)) +
        "px",
    });
  }, [env, menu]);
  if (!menu) {
    return null;
  }
  const first = firstShownChoice(selected, choices.length);
  return (
    <>
      <div class={styles.backdrop} data-app-actions-backdrop aria-hidden="true" onClick={env.dismiss} />
      <div
        ref={panel}
        style={position}
        class={styles.menu}
        role="menu"
        aria-label={t("home.appActions")}
        tabIndex={-1}
        aria-activedescendant={choices[selected] ? MENU_ITEM_ID_PREFIX + choiceKey(choices[selected]) : undefined}
      >
        <div class={styles.window} style={{ "--menu-visible-items": MENU_VISIBLE_ITEMS }}>
          <div class={styles.track} style={{ transform: "translate3d(0," + -first * MENU_ITEM_STEP_PX + "px,0)" }}>
            <div
              class={styles.focus}
              data-app-actions-focus
              aria-hidden="true"
              style={{ transform: "translate3d(0," + selected * MENU_ITEM_STEP_PX + "px,0)" }}
            />
            {choices.map((choice, i) => (
              <div
                key={choiceKey(choice)}
                class={styles.option}
                role="menuitem"
                id={MENU_ITEM_ID_PREFIX + choiceKey(choice)}
                aria-selected={selected === i}
                onClick={() => env.choose(i)}
              >
                <span class={styles.icon} aria-hidden="true">
                  <Icon icon={ACTION_ICONS[choice.action]} />
                </span>
                <span class={styles.label} dir={choice.folder ? "auto" : undefined}>
                  {choice.folder?.name || t(choice.label)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
};
