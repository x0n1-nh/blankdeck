import { APP_CARD_SIZE_OPTIONS } from "../../shared/apps/appCardSizes";
import { getHomeLayout, getHomeLayoutChoice, HOME_LAYOUT_CHOICES } from "../../shared/homeLayout";
import { useTranslation } from "../../shared/i18n/useTranslation";
import { ChoiceGroup } from "../components/ChoiceGroup";
import { ChoiceOption } from "../components/ChoiceOption/ChoiceOption";
import { SettingsField } from "../components/SettingsField/SettingsField";
import { SettingsToggle } from "../components/SettingsToggle/SettingsToggle";
import type { SettingsSectionProps } from "../types";

const APPEARANCE_OPTIONS = [
  { value: "classic", labelKey: "appearance.classic" },
  { value: "glass", labelKey: "appearance.glass" },
  { value: "pop", labelKey: "appearance.pop" },
  { value: "frost", labelKey: "appearance.frost" },
  { value: "gloss", labelKey: "appearance.gloss" },
  { value: "amethyst", labelKey: "appearance.amethyst" },
  { value: "mint", labelKey: "appearance.mint" },
  { value: "halo", labelKey: "appearance.halo" },
] as const;

// Q65B fork: Home dock look.
const DOCK_SPACING_OPTIONS = [
  { value: "compact", labelKey: "appearance.dockCompact" },
  { value: "standard", labelKey: "appearance.dockStandard" },
  { value: "wide", labelKey: "appearance.dockWide" },
] as const;

const DOCK_TRANSPARENCY_OPTIONS = [
  { value: "off", labelKey: "common.off" },
  { value: "medium", labelKey: "appearance.medium" },
  { value: "high", labelKey: "appearance.dockHigh" },
] as const;

const DOCK_POSITION_OPTIONS = [
  { value: "standard", labelKey: "appearance.dockStandard" },
  { value: "lower", labelKey: "appearance.dockLower" },
] as const;

export const AppearanceSettings = ({ settings, actions }: SettingsSectionProps) => {
  const { t } = useTranslation();
  const layout = getHomeLayout(settings.homeLayout);
  return (
    <>
      <SettingsField title={t("appearance.launcherLayout")} description={t(layout.hintKey)}>
        <ChoiceGroup
          id="home-layout"
          label={t("appearance.launcherLayout")}
          value={getHomeLayoutChoice(settings)}
          options={HOME_LAYOUT_CHOICES}
          onSelect={actions.setHomeLayoutChoice}
        />
      </SettingsField>
      <SettingsField title={t("appearance.title")} topAligned>
        <ChoiceGroup
          id="settings-appearance"
          label={t("appearance.title")}
          value={settings.theme}
          options={APPEARANCE_OPTIONS}
          onSelect={actions.setTheme}
        />
      </SettingsField>
      <SettingsField title={t("appearance.size")}>
        <ChoiceGroup
          id="home-card-columns"
          label={t("appearance.size")}
          value={String(settings.homeCardColumns)}
          options={APP_CARD_SIZE_OPTIONS}
          onSelect={(value) => actions.setHomeCardColumns(Number(value))}
        />
      </SettingsField>
      <SettingsField title={t("appearance.dockSpacing")}>
        <ChoiceGroup
          id="dock-spacing"
          label={t("appearance.dockSpacing")}
          value={settings.dockSpacing}
          options={DOCK_SPACING_OPTIONS}
          onSelect={actions.setDockSpacing}
        />
      </SettingsField>
      <SettingsField title={t("appearance.dockTransparency")} description={t("appearance.dockTransparencyHint")}>
        <ChoiceGroup
          id="dock-transparency"
          label={t("appearance.dockTransparency")}
          value={settings.dockTransparency}
          options={DOCK_TRANSPARENCY_OPTIONS}
          onSelect={actions.setDockTransparency}
        />
      </SettingsField>
      <SettingsField
        title={t("appearance.dockPosition")}
        description={t("appearance.dockPositionHint")}
        hidden={layout.dockPosition !== "preference"}
      >
        <ChoiceGroup
          id="dock-position"
          label={t("appearance.dockPosition")}
          value={settings.dockPosition}
          options={DOCK_POSITION_OPTIONS}
          onSelect={actions.setDockPosition}
        />
      </SettingsField>
      <SettingsField title={t("appearance.dockReset")} description={t("appearance.dockResetHint")}>
        <ChoiceOption id="dock-reset" onSelect={actions.resetDockLayout}>
          {t("appearance.dockResetAction")}
        </ChoiceOption>
      </SettingsField>
      <SettingsField title={t("appearance.performanceMode")} description={t("appearance.performanceHint")}>
        <SettingsToggle
          focusKey="performance-mode"
          label={t("appearance.performanceMode")}
          checked={settings.performanceMode}
          onChange={actions.setPerformanceMode}
        />
      </SettingsField>
    </>
  );
};
