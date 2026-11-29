import { FIXED_NAMES } from "../../../shared/fixedNames";
import { useStore } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { SettingsField } from "../../components/SettingsField/SettingsField";
import { SettingsHint } from "../../components/SettingsHint/SettingsHint";
import { useSettingsEnvironment } from "../../hooks/useSettingsEnvironment";

import styles from "./AboutSettings.module.css";

const projectUrl = "github.com/x0n1-nh/blankdeck";

// Q65B fork: the update checker is removed; `active` is kept for the pane interface.
export const AboutSettings = (_props: { active: boolean }) => {
  const { updates } = useSettingsEnvironment();
  const { t } = useTranslation();
  const { installedVersion } = useStore(updates);
  return (
    <>
      {/* Q65B fork: no update checks. The installed version is shown for support only. */}
      <SettingsField title={t("settings.about.installedVersion", { version: installedVersion })}>
        <SettingsHint>{t("dock.updatesDisabled")}</SettingsHint>
      </SettingsField>
      <div class={styles.info}>
        <img class={styles.logo} src="assets/brand/logo-dark.svg" alt={FIXED_NAMES.appName} />
        <p class={styles.paragraph + " " + styles.lead}>{t("settings.about.tagline")}</p>
        <p class={styles.paragraph}>{t("settings.about.summary")}</p>
        <dl class={styles.facts} data-about-facts>
          <dt class={styles.term}>{t("settings.about.licenseLabel")}</dt>
          <dd class={styles.definition}>{t("settings.about.licenseValue")}</dd>
          <dt class={styles.term}>{t("settings.about.madeByLabel")}</dt>
          <dd class={styles.definition}>{t("settings.about.madeByValue")}</dd>
          <dt class={styles.term}>{t("settings.about.basedOnLabel")}</dt>
          <dd class={styles.definition}>{t("settings.about.basedOnValue")}</dd>
          <dt class={styles.term}>{t("settings.about.project")}</dt>
          <dd class={styles.definition}>
            <code>{projectUrl}</code>
          </dd>
          <dt class={styles.term}>{t("settings.about.feedbackLabel")}</dt>
          <dd class={styles.definition}>{t("settings.about.feedbackValue")}</dd>
        </dl>
        <p class={styles.paragraph + " " + styles.community}>{t("settings.about.community")}</p>
      </div>
    </>
  );
};
