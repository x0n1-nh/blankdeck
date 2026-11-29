// Q65B fork: Settings › Apps, the switch that turns the background Watcher off ("Safe Mode"). The service owns the
// saved choice: it is read when the section opens and shown only as the service reports it.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type { WatcherSwitch } from "../../../../contracts/homeWatcher";
import { useStore } from "../../../../shared/hooks/useStore";
import type { MessageKey } from "../../../../shared/i18n/catalogues";
import { useTranslation } from "../../../../shared/i18n/useTranslation";
import { SettingsField } from "../../../components/SettingsField/SettingsField";
import { SettingsHint } from "../../../components/SettingsHint/SettingsHint";
import { SettingsToggle } from "../../../components/SettingsToggle/SettingsToggle";
import { useSettingsEnvironment } from "../../../hooks/useSettingsEnvironment";

type View =
  | { readonly kind: "checking" | "unavailable" }
  | { readonly kind: "ready"; readonly value: WatcherSwitch; readonly refused: boolean };

const hintFor = (view: View): MessageKey => {
  if (view.kind !== "ready") {
    return view.kind === "checking" ? "watcher.checking" : "watcher.unavailable";
  }
  if (view.refused) {
    return "watcher.onFailed";
  }
  if (view.value.status === "unreadable") {
    return "watcher.paused";
  }
  if (view.value.status === "unsaved") {
    return "watcher.unsaved";
  }
  return view.value.enabled ? "watcher.onHint" : "watcher.offHint";
};

export const WatcherSettings = ({ active }: { active: boolean }) => {
  const { t } = useTranslation();
  const { services, navigation, drawer } = useSettingsEnvironment();
  const { category, expanded } = useStore(drawer);
  const shown = active && expanded && category === "apps";
  const [view, setView] = useState<View>({ kind: "checking" });
  // A reply to an earlier request, or one that arrives after the section is left, is ignored.
  const latest = useRef(0);
  const pending = useRef(false);

  const send = useCallback(
    (asked: boolean | null) => {
      const request = ++latest.current;
      pending.current = true;
      const settle = (next: View) => {
        if (request === latest.current) {
          pending.current = false;
          setView(next);
        }
      };
      const done = (value: WatcherSwitch) =>
        settle({ kind: "ready", value, refused: asked === true && !value.enabled });
      const failed = () => settle({ kind: "unavailable" });
      if (asked === null) {
        services.watcher.readSwitch(done, failed);
      } else {
        services.watcher.setSwitch(asked, done, failed);
      }
    },
    [services.watcher],
  );

  useEffect(() => {
    if (!shown) {
      return undefined;
    }
    setView({ kind: "checking" });
    send(null);
    return () => {
      latest.current += 1;
      pending.current = false;
    };
  }, [send, shown]);

  // The hint's height changes with its text.
  useEffect(() => {
    navigation.invalidate();
  }, [navigation, view]);

  return (
    <div id="watcher-settings">
      <SettingsField
        title={t("watcher.title")}
        description={t("watcher.description")}
        details={
          <SettingsHint>
            <span role="status">{t(hintFor(view))}</span>
          </SettingsHint>
        }
      >
        <SettingsToggle
          focusKey="watcher:enabled"
          label={t("watcher.title")}
          checked={view.kind === "ready" && view.value.enabled}
          disabled={view.kind !== "ready"}
          onChange={(checked) => {
            if (!pending.current) {
              send(checked);
            }
          }}
        />
      </SettingsField>
    </div>
  );
};
