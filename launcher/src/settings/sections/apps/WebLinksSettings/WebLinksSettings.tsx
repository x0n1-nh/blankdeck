// Q65B fork: add or remove dock web links with the remote (TV on-screen keyboard for text).
import { useState } from "preact/hooks";

import type { WebLink } from "../../../../contracts/preferences";
import { WEB_LINK_NAME_MAX_LENGTH, WEB_LINK_URL_MAX_LENGTH } from "../../../../services/preferences/normalizeSettings";
import { useTranslation } from "../../../../shared/i18n/useTranslation";
import { ChoiceOption } from "../../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../../components/ControlGroup/ControlGroup";
import { SettingsField } from "../../../components/SettingsField/SettingsField";
import { SettingsHint } from "../../../components/SettingsHint/SettingsHint";
import { SettingsSection } from "../../../components/SettingsSection/SettingsSection";
import { SettingsTextInput } from "../../../components/SettingsTextInput/SettingsTextInput";
import type { SettingsActions } from "../../../types";

interface Props {
  actions: SettingsActions;
  links: readonly WebLink[];
}

export const WebLinksSettings = ({ actions, links }: Props) => {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  const add = () => {
    if (actions.addWebLink(name, url)) {
      setName("");
      setUrl("");
      setError(false);
    } else {
      setError(true);
    }
  };
  return (
    <SettingsSection title={t("dock.webLinks")} description={t("dock.webLinksHint")}>
      <div id="web-links">
        {links.map((link) => (
          <SettingsField key={link.id} title={link.name} description={link.url}>
            <ControlGroup id={"web-link-actions:" + link.id}>
              <ChoiceOption
                id={"web-link-remove:" + link.id}
                inline
                fill
                onSelect={() => actions.removeWebLink(link.id)}
              >
                {t("dock.remove")}
              </ChoiceOption>
            </ControlGroup>
          </SettingsField>
        ))}
        <SettingsField title={t("dock.webName")}>
          <SettingsTextInput
            focusKey="web-link-name"
            value={name}
            maxLength={WEB_LINK_NAME_MAX_LENGTH}
            placeholder={t("dock.webNamePlaceholder")}
            label={t("dock.webName")}
            onCommit={setName}
          />
        </SettingsField>
        <SettingsField
          title={t("dock.webUrl")}
          detailsHidden={!error}
          details={
            <SettingsHint role="status" hidden={!error}>
              {t("dock.webInvalid")}
            </SettingsHint>
          }
        >
          <SettingsTextInput
            focusKey="web-link-url"
            value={url}
            maxLength={WEB_LINK_URL_MAX_LENGTH}
            placeholder={t("dock.webUrlPlaceholder")}
            label={t("dock.webUrl")}
            onCommit={(value) => {
              setUrl(value);
              setError(false);
            }}
          />
        </SettingsField>
        <SettingsField title={t("dock.webAdd")}>
          <ControlGroup id="web-link-add-actions">
            <ChoiceOption id="web-link-add" inline fill onSelect={add}>
              {t("dock.webAdd")}
            </ChoiceOption>
          </ControlGroup>
        </SettingsField>
      </div>
    </SettingsSection>
  );
};
