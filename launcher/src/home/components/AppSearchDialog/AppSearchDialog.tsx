// Q65B fork: the All apps search box. Done or OK shows the matching apps, Back cancels.
import { APP_SEARCH_MAX_LENGTH } from "../../../shared/apps/appSearch";
import { useStoreSelector } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import type { HomeEnvironment } from "../../types";
import { HomeTextDialog } from "../HomeTextDialog/HomeTextDialog";

export const AppSearchDialog = ({ env }: { env: HomeEnvironment }) => {
  const { t } = useTranslation();
  // Subscribed so the box appears and disappears with the state.
  useStoreSelector(env.state, (state) => state.searching);
  const query = useStoreSelector(env.state, (state) => state.query);
  return (
    <HomeTextDialog
      env={env}
      isOpen={() => env.state.getSnapshot().searching}
      openKey="app-search"
      title={t("search.title")}
      fieldLabel={t("search.field")}
      hint={t("search.hint")}
      defaultValue={query}
      placeholder={t("search.field")}
      maxLength={APP_SEARCH_MAX_LENGTH}
      enterKeyHint="search"
      onSubmit={env.applySearch}
      onClose={env.closeSearch}
    />
  );
};
