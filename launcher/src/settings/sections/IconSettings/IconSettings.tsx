// Q65B fork: App icons, part of Settings › Apps. The entry to change is chosen on Home (hold OK on it, then Change
// icon), so this lists only that entry and those that already have their own icon.
import { useEffect, useRef, useState } from "preact/hooks";

import type { InstalledApp } from "../../../contracts/launcher";
import type { UsbImage } from "../../../platform/tizen/createWallpaperPlatform";
import { findWebLink, parseDockEntry } from "../../../shared/dock/dockEntries";
import { dockEntryLabel } from "../../../shared/dock/dockEntryLabel";
import { useStore } from "../../../shared/hooks/useStore";
import type { MessageKey } from "../../../shared/i18n/catalogues";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { ICON_EXTENSION, ICON_LIMITS } from "../../../shared/wallpaper/iconFiles";
import { ChoiceOption } from "../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../components/ControlGroup/ControlGroup";
import { SettingsField } from "../../components/SettingsField/SettingsField";
import { SettingsHint } from "../../components/SettingsHint/SettingsHint";
import { SettingsSection } from "../../components/SettingsSection/SettingsSection";
import { useServiceTransfer } from "../../hooks/useServiceTransfer";
import { useSettingsEnvironment } from "../../hooks/useSettingsEnvironment";

import styles from "./IconSettings.module.css";

// One control starts and cancels the transfer, so the highlight stays on it.
const IMPORT_KEY = "app-icon:import";

interface Props {
  active: boolean;
  apps: readonly InstalledApp[];
}

export const IconSettings = ({ active, apps }: Props) => {
  const { t } = useTranslation();
  const { services, navigation, settings, actions, drawer } = useSettingsEnvironment();
  const { category, expanded, iconTarget } = useStore(drawer);
  const { customIcons, inputNames, webLinks } = useStore(settings);
  const shown = active && expanded && category === "apps";
  const [usb, setUsb] = useState<readonly UsbImage[] | null>(null);
  const [message, setMessage] = useState<MessageKey | null>(null);
  const wallpaper = services.wallpaper;
  const dockEntry = (id: string) => {
    const entry = parseDockEntry(services.config, id);
    // A removed web link has nothing left to change.
    return entry && entry.kind !== "folder" && (entry.kind !== "web" || findWebLink(webLinks, entry)) ? entry : null;
  };
  const title = (id: string) => {
    const entry = dockEntry(id);
    if (entry) {
      return dockEntryLabel(entry, { inputNames, webLinks }, t);
    }
    const app = apps.find((item) => item.id === id);
    return app ? services.describeApp(app).title : id;
  };
  const known = (id: string) => !!dockEntry(id) || apps.some((app) => app.id === id);
  const target = iconTarget && known(iconTarget) ? iconTarget : undefined;
  const current = target ? customIcons[target] : undefined;
  // The app that the open page, or the list of USB files, is for.
  const [chosen, setChosen] = useState("");
  // Counts departures: a copy that finishes after one, perhaps after a reset, is discarded.
  const left = useRef(0);
  const room = (app: string) => !!customIcons[app] || Object.keys(customIcons).length < ICON_LIMITS.MAX_CUSTOM;
  const apply = (app: string, image: Readonly<{ file: string; uri: string }>) => {
    actions.setCustomIcon(app, { file: image.file, uri: image.uri });
    setUsb(null);
    setMessage("appIcon.changed");
  };
  const page = useServiceTransfer<"icon">({
    shown,
    wallpaper,
    onFailed: () => setMessage("appIcon.unavailable"),
    onClosed: () => setMessage("appIcon.closed"),
    onLeave() {
      left.current += 1;
      setUsb(null);
      setMessage(null);
    },
    take(_kind, next, request) {
      const received = next.icon;
      return received && received.request === request ? () => apply(chosen, received) : null;
    },
  });
  useEffect(() => {
    navigation.invalidate();
  }, [navigation, target, page.transfer, page.state, usb, message, customIcons]);

  const startImport = (app: string) => {
    setUsb(null);
    setMessage(room(app) ? null : "appIcon.full");
    if (room(app)) {
      setChosen(app);
      page.start("icon", "icon/receive");
    }
  };
  const findUsb = (app: string) => {
    if (page.transfer) {
      page.stop();
    }
    setChosen(app);
    setMessage("appIcon.searching");
    wallpaper.listUsb((pictures) => {
      setUsb(pictures);
      setMessage(pictures.length ? null : "appIcon.noUsb");
    }, ICON_EXTENSION);
  };
  const chooseUsb = (file: UsbImage) => {
    if (!room(chosen)) {
      setMessage("appIcon.full");
      return;
    }
    // The list is about to disappear: the highlight moves to a control that stays.
    navigation.select(IMPORT_KEY);
    const startedAt = left.current;
    const app = chosen;
    wallpaper.copyIconFromUsb(file, (copied) => {
      if (left.current !== startedAt) {
        if (copied) {
          wallpaper.removeFile(copied.file);
        }
      } else if (copied) {
        apply(app, copied);
      } else {
        setMessage("appIcon.failed");
      }
    });
  };
  const restore = (app: string) => {
    // This button disappears. With a chosen app, move to a control that stays and deletes nothing; otherwise OK
    // does nothing until the highlight moves (see Navigation.highlighted).
    if (target) {
      navigation.select(IMPORT_KEY);
    }
    setMessage("appIcon.restored");
    actions.clearCustomIcon(app);
  };
  const others = Object.keys(customIcons).filter((app) => app !== target);
  const session = page.transfer ? page.state?.import : null;

  return (
    <SettingsSection title={t("settings.icons.title")} description={target ? undefined : t("appIcon.howTo")}>
      <div id="icon-settings">
        {target ? (
          <SettingsField
            title={title(target)}
            description={t("appIcon.hint")}
            details={
              <>
                {session ? (
                  <SettingsHint>
                    <span data-icon-page>
                      {t("appIcon.pageOpen", {
                        address: "http://" + (page.address || t("wallpaperImage.tvAddress")) + ":" + session.port,
                        pin: session.pin,
                        time: new Date(session.expiresAt).toTimeString().slice(0, 5),
                      })}
                    </span>
                  </SettingsHint>
                ) : null}
                {message ? (
                  <SettingsHint>
                    <span role="status">{t(message)}</span>
                  </SettingsHint>
                ) : null}
                {current ? <img class={styles.preview} src={current.uri} alt="" data-icon-preview /> : null}
              </>
            }
          >
            <ControlGroup id="app-icon-actions">
              <ChoiceOption
                id={IMPORT_KEY}
                inline
                fill
                onSelect={page.transfer ? page.stop : () => startImport(target)}
              >
                {t(page.transfer ? "backup.cancel" : "appIcon.fromDevice")}
              </ChoiceOption>
              <ChoiceOption id="app-icon:usb" inline fill onSelect={() => findUsb(target)}>
                {t("wallpaperImage.findUsb")}
              </ChoiceOption>
              {current ? (
                <ChoiceOption id="app-icon:restore" inline fill onSelect={() => restore(target)}>
                  {t("appIcon.restore")}
                </ChoiceOption>
              ) : null}
              {(usb && chosen === target ? usb : []).map((file) => (
                <ChoiceOption
                  key={file.path}
                  id={"app-icon:usb:" + file.path}
                  inline
                  truncate
                  onSelect={() => chooseUsb(file)}
                >
                  {file.name}
                </ChoiceOption>
              ))}
            </ControlGroup>
          </SettingsField>
        ) : null}
        {others.map((app) => (
          <SettingsField key={app} title={title(app)}>
            <ControlGroup id={"app-icon-restore-" + app}>
              <ChoiceOption id={"app-icon:restore:" + app} inline fill onSelect={() => restore(app)}>
                {t("appIcon.restore")}
              </ChoiceOption>
            </ControlGroup>
          </SettingsField>
        ))}
      </div>
    </SettingsSection>
  );
};
