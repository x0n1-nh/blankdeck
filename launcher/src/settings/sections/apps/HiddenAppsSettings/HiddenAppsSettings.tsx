// Q65B fork: the apps hidden from All apps, each with a way back. Absent while nothing is hidden.
import type { InstalledApp } from "../../../../contracts/launcher";
import { useTranslation } from "../../../../shared/i18n/useTranslation";
import { ChoiceOption } from "../../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../../components/ControlGroup/ControlGroup";
import { SettingsField } from "../../../components/SettingsField/SettingsField";
import { SettingsSection } from "../../../components/SettingsSection/SettingsSection";
import type { SettingsActions, SettingsServices } from "../../../types";

interface Props {
  actions: Pick<SettingsActions, "showApp">;
  apps: readonly InstalledApp[];
  describeApp: SettingsServices["describeApp"];
  hiddenApps: readonly string[];
}

export const HiddenAppsSettings = ({ actions, apps, describeApp, hiddenApps }: Props) => {
  const { t } = useTranslation();
  // An uninstalled app stays saved as hidden but has nothing to list.
  const hidden = apps.filter((app) => hiddenApps.includes(app.id));
  if (!hidden.length) {
    return null;
  }
  return (
    <SettingsSection title={t("apps.hidden")} description={t("apps.hiddenHint")}>
      <div id="hidden-apps">
        {hidden.map((app) => (
          <SettingsField key={app.id} title={describeApp(app).title}>
            <ControlGroup id={"hidden-app-actions:" + app.id}>
              <ChoiceOption id={"hidden-app-show:" + app.id} inline fill onSelect={() => actions.showApp(app.id)}>
                {t("apps.showAgain")}
              </ChoiceOption>
            </ControlGroup>
          </SettingsField>
        ))}
      </div>
    </SettingsSection>
  );
};
