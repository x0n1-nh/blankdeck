// Q65B fork: create, rename and delete dock folders; they are filled from Home (hold OK, Move to folder).
import { useState } from "preact/hooks";

import type { AppFolder } from "../../../../contracts/preferences";
import { FOLDER_NAME_MAX_LENGTH, MAX_FOLDERS } from "../../../../shared/dock/folders";
import { useTranslation } from "../../../../shared/i18n/useTranslation";
import { ChoiceGroup } from "../../../components/ChoiceGroup";
import { ChoiceOption } from "../../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../../components/ControlGroup/ControlGroup";
import { SettingsField } from "../../../components/SettingsField/SettingsField";
import { SettingsSection } from "../../../components/SettingsSection/SettingsSection";
import { SettingsTextInput } from "../../../components/SettingsTextInput/SettingsTextInput";
import type { SettingsActions } from "../../../types";

interface Props {
  actions: SettingsActions;
  folders: readonly AppFolder[];
  homeInitialized: boolean;
}

export const FoldersSettings = ({ actions, folders, homeInitialized }: Props) => {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const folder = folders.find((item) => item.id === editing) || folders[0] || null;
  const canAdd = homeInitialized && folders.length < MAX_FOLDERS;
  const label = (item: AppFolder) => item.name || t("folders.untitled");
  return (
    <SettingsSection title={t("folders.title")} description={t("folders.hint")}>
      <div id="folders">
        <SettingsField title={t("folders.newName")}>
          <SettingsTextInput
            focusKey="folder-new-name"
            value={name}
            maxLength={FOLDER_NAME_MAX_LENGTH}
            placeholder={t("folders.untitled")}
            label={t("folders.newName")}
            onCommit={setName}
          />
        </SettingsField>
        <SettingsField title={t("folders.create")}>
          <ControlGroup id="folder-create-actions">
            <ChoiceOption
              id="folder-create"
              inline
              fill
              disabled={!canAdd}
              onSelect={() => {
                const id = actions.addFolder(name);
                if (id) {
                  setName("");
                  setEditing(id);
                }
              }}
            >
              {t("folders.create")}
            </ChoiceOption>
          </ControlGroup>
        </SettingsField>
        {folder ? (
          <>
            <SettingsField title={t("folders.edit")}>
              <ChoiceGroup
                id="folder-edit"
                label={t("folders.edit")}
                value={folder.id}
                options={folders.map((item) => ({ value: item.id, label: label(item) }))}
                onSelect={setEditing}
              />
            </SettingsField>
            <SettingsField title={t("folders.name")}>
              <SettingsTextInput
                key={folder.id}
                focusKey="folder-name"
                value={folder.name}
                maxLength={FOLDER_NAME_MAX_LENGTH}
                placeholder={t("folders.untitled")}
                label={t("folders.name")}
                onCommit={(value) => actions.renameFolder(folder.id, value)}
              />
            </SettingsField>
            <SettingsField title={t("folders.delete")} description={t("folders.deleteHint")}>
              <ControlGroup id="folder-delete-actions">
                <ChoiceOption
                  id="folder-delete"
                  inline
                  fill
                  onSelect={() => {
                    setEditing(null);
                    actions.deleteFolder(folder.id);
                  }}
                >
                  {t("folders.delete")}
                </ChoiceOption>
              </ControlGroup>
            </SettingsField>
          </>
        ) : null}
      </div>
    </SettingsSection>
  );
};
