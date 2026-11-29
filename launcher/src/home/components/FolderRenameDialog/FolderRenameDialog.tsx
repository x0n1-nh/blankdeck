// Q65B fork: renames a dock folder from Home. Done or OK saves, Back cancels.
import { findFolder, FOLDER_NAME_MAX_LENGTH } from "../../../shared/dock/folders";
import { useStore, useStoreSelector } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import type { HomeEnvironment } from "../../types";
import { HomeTextDialog } from "../HomeTextDialog/HomeTextDialog";

export const FolderRenameDialog = ({ env }: { env: HomeEnvironment }) => {
  const { t } = useTranslation();
  const rename = useStoreSelector(env.state, (state) => state.rename);
  const { folders } = useStore(env.settings);
  const folder = rename ? findFolder(folders, rename.id) : null;
  return (
    <HomeTextDialog
      env={env}
      isOpen={() => {
        // Nothing is shown for a folder that is gone.
        const current = env.state.getSnapshot().rename;
        return current !== null && findFolder(env.settings.getSnapshot().folders, current.id) !== null;
      }}
      openKey={rename?.id || ""}
      title={t("folders.rename")}
      fieldLabel={t("folders.name")}
      hint={t("folders.renameHint")}
      defaultValue={folder?.name || ""}
      placeholder={t("folders.untitled")}
      maxLength={FOLDER_NAME_MAX_LENGTH}
      enterKeyHint="done"
      onSubmit={env.renameFolder}
      onClose={env.closeRename}
    />
  );
};
