// Q65B fork: Settings › Backup and reset. A backup is saved to, or restored from, a phone or computer through the
// service's temporary local page. A received file changes nothing until it is validated and confirmed here.
import { useEffect, useState } from "preact/hooks";

import { type BackupProblem, type BackupResult, createBackup, readBackup } from "../../../shared/backup/backupFormat";
import { useStore } from "../../../shared/hooks/useStore";
import type { MessageKey } from "../../../shared/i18n/catalogues";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { ChoiceOption } from "../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../components/ControlGroup/ControlGroup";
import { SettingsField } from "../../components/SettingsField/SettingsField";
import { SettingsHint } from "../../components/SettingsHint/SettingsHint";
import { useServiceTransfer } from "../../hooks/useServiceTransfer";
import { useSettingsEnvironment } from "../../hooks/useSettingsEnvironment";

const SEND_KEY = "backup:send";
const RECEIVE_KEY = "backup:receive";
const RESET_KEY = "data-reset";
const PROBLEMS: Readonly<Record<BackupProblem, MessageKey>> = {
  malformed: "backup.problemMalformed",
  foreign: "backup.problemForeign",
  version: "backup.problemNewer",
  unsupported: "backup.problemNewer",
  invalid: "backup.problemInvalid",
  size: "backup.problemSize",
};

type Transfer = "send" | "receive";
type Field = Transfer | "reset";
type Restore = Extract<BackupResult, { ok: true }>;

export const DataSettings = ({ active }: { active: boolean }) => {
  const { t } = useTranslation();
  const { services, navigation, settings, actions, updates, drawer } = useSettingsEnvironment();
  const { category, expanded } = useStore(drawer);
  const shown = active && expanded && category === "data";
  const [restore, setRestore] = useState<Restore | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<Readonly<{ field: Field; key: MessageKey }> | null>(null);
  const backupPage = useServiceTransfer<Transfer>({
    shown,
    wallpaper: services.wallpaper,
    onFailed: (field) => setMessage({ field, key: "backup.unavailable" }),
    onClosed: (field) => setMessage({ field, key: field === "send" ? "backup.sendClosed" : "backup.receiveClosed" }),
    // An unconfirmed restore is dropped.
    onLeave() {
      setRestore(null);
      setConfirming(false);
      setMessage(null);
    },
    take(field, next, request) {
      const received = next.backup;
      if (field !== "receive" || !received || received.request !== request) {
        return null;
      }
      return () => {
        const result = readBackup(received.text, settings.getSnapshot(), settings.normalize);
        if (result.ok) {
          setRestore(result);
        } else {
          setMessage({ field: "receive", key: PROBLEMS[result.problem] });
        }
      };
    },
  });
  const { transfer, state, address, stop } = backupPage;

  const start = (next: Transfer) => {
    setRestore(null);
    setConfirming(false);
    setMessage(null);
    if (next === "send") {
      const text = createBackup(settings.getSnapshot(), updates.getSnapshot().installedVersion, new Date());
      backupPage.start(next, "backup/send", text);
    } else {
      backupPage.start(next, "backup/receive");
    }
  };

  useEffect(() => {
    navigation.invalidate();
  }, [navigation, transfer, state, restore, confirming, message]);

  // The chosen button disappears: move the highlight to one that stays and changes nothing.
  const applyRestore = (file: Restore) => {
    navigation.select(RECEIVE_KEY);
    setRestore(null);
    actions.replaceSettings(file.settings);
    setMessage({ field: "receive", key: "backup.restored" });
  };
  const cancelRestore = () => {
    navigation.select(RECEIVE_KEY);
    setRestore(null);
  };
  const reset = () => {
    navigation.select(RESET_KEY);
    setConfirming(false);
    actions.resetLauncher();
    setMessage({ field: "reset", key: "backup.resetDone" });
  };
  const toggleReset = () => {
    if (transfer) {
      stop();
    }
    setRestore(null);
    setMessage(null);
    setConfirming(!confirming);
  };

  const result = (field: Field) =>
    message?.field === field ? (
      <SettingsHint>
        <span role="status">{t(message.key)}</span>
      </SettingsHint>
    ) : undefined;
  const page = (field: Transfer) =>
    transfer === field && state?.import ? (
      <SettingsHint>
        <span data-backup-page>
          {t(field === "send" ? "backup.sendOpen" : "backup.receiveOpen", {
            address: "http://" + (address || t("wallpaperImage.tvAddress")) + ":" + state.import.port,
            pin: state.import.pin,
            time: new Date(state.import.expiresAt).toTimeString().slice(0, 5),
          })}
        </span>
      </SettingsHint>
    ) : undefined;

  return (
    <div id="data-settings">
      <SettingsField
        title={t("backup.save")}
        description={t("backup.saveHint")}
        details={page("send") || result("send")}
      >
        <ControlGroup id="backup-send-actions">
          <ChoiceOption id={SEND_KEY} inline fill onSelect={transfer === "send" ? stop : () => start("send")}>
            {t(transfer === "send" ? "backup.cancel" : "backup.saveAction")}
          </ChoiceOption>
        </ControlGroup>
      </SettingsField>
      <SettingsField
        title={t("backup.restore")}
        description={t("backup.restoreHint")}
        details={page("receive") || result("receive")}
      >
        <ControlGroup id="backup-receive-actions">
          <ChoiceOption id={RECEIVE_KEY} inline fill onSelect={transfer === "receive" ? stop : () => start("receive")}>
            {t(transfer === "receive" ? "backup.cancel" : "backup.restoreAction")}
          </ChoiceOption>
        </ControlGroup>
      </SettingsField>
      {restore ? (
        <SettingsField
          title={t("backup.confirm")}
          description={t("backup.summary", {
            dock: restore.summary.dock,
            folders: restore.summary.folders,
            links: restore.summary.links,
            hidden: restore.summary.hidden,
          })}
        >
          <ControlGroup id="backup-confirm-actions">
            <ChoiceOption id="backup:cancel" inline fill onSelect={cancelRestore}>
              {t("backup.cancel")}
            </ChoiceOption>
            <ChoiceOption id="backup:apply" inline fill onSelect={() => applyRestore(restore)}>
              {t("backup.apply")}
            </ChoiceOption>
          </ControlGroup>
        </SettingsField>
      ) : null}
      <SettingsField
        title={t("backup.reset")}
        description={t(confirming ? "backup.resetWarning" : "backup.resetHint")}
        details={result("reset")}
      >
        <ControlGroup id="data-reset-actions">
          {/* The same button cancels, so a second OK by mistake changes nothing. */}
          <ChoiceOption id={RESET_KEY} inline fill onSelect={toggleReset}>
            {t(confirming ? "backup.cancel" : "backup.resetAction")}
          </ChoiceOption>
          {confirming ? (
            <ChoiceOption id="data-reset-confirm" inline fill onSelect={reset}>
              {t("backup.resetConfirm")}
            </ChoiceOption>
          ) : null}
        </ControlGroup>
      </SettingsField>
    </div>
  );
};
