import { Gamepad2, Globe, Tv } from "lucide-preact";

import type { InputOption, InstalledApp, LauncherConfig } from "../../../../contracts/launcher";
import type { AppFolder, WebLink } from "../../../../contracts/preferences";
import { withoutHiddenApps } from "../../../../shared/apps/hiddenApps";
import { webLinkEntryId } from "../../../../shared/dock/dockEntries";
import { isOnHome } from "../../../../shared/dock/folders";
import { useTranslation } from "../../../../shared/i18n/useTranslation";
import { SettingsSection } from "../../../components/SettingsSection/SettingsSection";
import type { SettingsActions, SettingsServices } from "../../../types";
import { AppOption } from "../AppOption/AppOption";
import { AppStoreOption } from "../AppStoreOption/AppStoreOption";
import { DockOption } from "../DockOption/DockOption";

import styles from "./HomeAppsSettings.module.css";

interface Props {
  actions: SettingsActions;
  active: boolean;
  apps: readonly InstalledApp[];
  config: LauncherConfig;
  describeApp: SettingsServices["describeApp"];
  // Q65B fork: an entry in a folder counts as on Home; unticking it takes it out of its folder.
  folders: readonly AppFolder[];
  hiddenApps: readonly string[];
  home: readonly string[];
  inputNames: Readonly<Record<string, string>>;
  inputs: readonly InputOption[];
  webLinks: readonly WebLink[];
}

export const HomeAppsSettings = ({
  home,
  apps,
  actions,
  describeApp,
  active,
  config,
  inputs,
  inputNames,
  webLinks,
  hiddenApps,
  folders,
}: Props) => {
  const { t } = useTranslation();
  const selected = (id: string) => isOnHome({ home, folders }, id);
  const key = (id: string) => "app:" + id;
  const onToggle = actions.toggleApp;
  return (
    <SettingsSection title={t("apps.show")} description={t("apps.hint")}>
      <div id="all-apps" class={styles.grid}>
        <AppStoreOption onSelect={actions.openStore} />
        <DockOption
          id={config.PS5_ID}
          icon={Gamepad2}
          label={t("dock.ps5")}
          focusKey={key(config.PS5_ID)}
          selected={selected(config.PS5_ID)}
          onSelect={() => onToggle(config.PS5_ID)}
        />
        {inputs
          .filter((input) => /^HDMI \d+$/.test(input.port))
          .map((input) => {
            const id = config.INPUT_ENTRY_PREFIX + input.port.replace(" ", ".");
            return (
              <DockOption
                key={id}
                id={id}
                icon={Tv}
                label={inputNames[input.port] || input.placeholder || input.port}
                focusKey={key(id)}
                selected={selected(id)}
                onSelect={() => onToggle(id)}
              />
            );
          })}
        {webLinks.map((link) => {
          const id = webLinkEntryId(config, link);
          return (
            <DockOption
              key={id}
              id={id}
              icon={Globe}
              label={link.name}
              focusKey={key(id)}
              selected={selected(id)}
              onSelect={() => onToggle(id)}
            />
          );
        })}
        {withoutHiddenApps(apps, hiddenApps).map((app) => (
          <AppOption
            key={app.id}
            app={app}
            focusKey={key(app.id)}
            selected={selected(app.id)}
            active={active}
            onSelect={() => onToggle(app.id)}
            describeApp={describeApp}
          />
        ))}
      </div>
    </SettingsSection>
  );
};
