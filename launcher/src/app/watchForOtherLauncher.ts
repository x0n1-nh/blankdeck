import type { AppsService } from "../contracts/apps";
import { OTHER_LAUNCHER_APP_IDS } from "../service/protocol";

const NOTICE_MS = 15000;

/** Says so each time app discovery finds the earlier launcher installed beside this one. */
export const watchForOtherLauncher = (
  apps: Pick<AppsService, "getSnapshot" | "subscribeDiscovery">,
  notify: (key: "coexistence.otherLauncher", duration: number) => void,
) =>
  apps.subscribeDiscovery(() => {
    if (apps.getSnapshot().inventory.some((app) => OTHER_LAUNCHER_APP_IDS.includes(app.id))) {
      notify("coexistence.otherLauncher", NOTICE_MS);
    }
  });
