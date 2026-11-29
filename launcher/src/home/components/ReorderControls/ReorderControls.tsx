import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-preact";

import { getHomeAppArrangement, getHomeLineLength } from "../../../shared/homeLayout";
import { useStore } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { Icon } from "../../../shared/icons/Icon/Icon";
import type { HomeEnvironment } from "../../types";

import styles from "./ReorderControls.module.css";
const DIRECTION_ICONS = [
  { direction: "left", icon: ChevronLeft },
  { direction: "right", icon: ChevronRight },
  { direction: "up", icon: ChevronUp },
  { direction: "down", icon: ChevronDown },
] as const;
export const ReorderControls = ({ env, id }: { env: HomeEnvironment; id: string }) => {
  const { draft } = useStore(env.state);
  const { language } = useTranslation();
  const settings = useStore(env.settings);
  const ids = draft || settings.home;
  const index = ids.indexOf(id);
  const columns = getHomeLineLength(settings);
  const arrangement = getHomeAppArrangement(settings);
  const sideways = arrangement !== "column";
  const upright = arrangement !== "scroll";
  const allowed = {
    left: sideways && (language === "ar" ? index < ids.length - 1 : index > 0),
    right: sideways && (language === "ar" ? index > 0 : index < ids.length - 1),
    up: upright && index >= columns,
    down: upright && index + columns < ids.length,
  };
  return (
    <>
      {DIRECTION_ICONS.filter(({ direction }) => allowed[direction]).map(({ direction, icon }) => (
        <div key={direction} class={styles.arrow} data-reorder-arrow data-direction={direction} aria-hidden="true">
          <Icon icon={icon} />
        </div>
      ))}
    </>
  );
};
