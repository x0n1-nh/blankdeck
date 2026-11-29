// Q65B fork: a one-field text box over Home. The field opens the TV keyboard; Done or OK submits, Back cancels.
import { flushSync } from "preact/compat";
import { useLayoutEffect, useRef } from "preact/hooks";

import { useStoreSelector } from "../../../shared/hooks/useStore";
import { useInputScope } from "../../../shared/input/useInputScope";
import type { HomeEnvironment } from "../../types";

import styles from "./HomeTextDialog.module.css";

const NATIVE_CONFIRM_KEY = "Enter";

interface Props {
  defaultValue: string;
  enterKeyHint: "done" | "search";
  env: HomeEnvironment;
  fieldLabel: string;
  hint: string;
  // True while the box is shown. It must be false whenever nothing is rendered, so the box never holds the remote.
  isOpen(): boolean;
  maxLength: number;
  onClose(): void;
  onSubmit(value: string): void;
  // Changes when a different box opens.
  openKey: string;
  placeholder: string;
  title: string;
}

export const HomeTextDialog = ({
  env,
  isOpen,
  openKey,
  title,
  fieldLabel,
  hint,
  defaultValue,
  placeholder,
  maxLength,
  enterKeyHint,
  onSubmit,
  onClose,
}: Props) => {
  const active = useStoreSelector(env.state, (state) => state.active);
  const input = useRef<HTMLInputElement>(null);
  useInputScope({
    allowActionRepeats: true,
    modal: true,
    subscribe: env.state.subscribe,
    isActive: () => env.state.getSnapshot().active && isOpen(),
    handle({ action, code, nativeEvent, phase }) {
      if (phase === "up" || (nativeEvent.isComposing && action !== "done")) {
        return "native";
      }
      const field = input.current;
      const typing = field !== null && document.activeElement === field;
      const submit =
        code === env.runtime.config.KEY.ENTER || nativeEvent.key === NATIVE_CONFIRM_KEY || action === "done";
      if (action === "back" || action === "cancel") {
        flushSync(onClose);
        return "handled";
      }
      // The keyboard's own Done submits even if the keyboard already took focus from the field.
      if (field && submit && (typing || action === "done")) {
        const value = field.value;
        flushSync(() => onSubmit(value));
        return "handled";
      }
      if (submit) {
        // The keyboard was closed without Done: OK opens it again.
        field?.focus();
        return "handled";
      }
      return typing ? "native" : "handled";
    },
  });
  const shown = isOpen();
  useLayoutEffect(() => {
    if (shown && active) {
      input.current?.focus();
    }
  }, [shown, openKey, active]);
  if (!shown) {
    return null;
  }
  return (
    <>
      <div class={styles.backdrop} aria-hidden="true" onClick={onClose} />
      <div class={styles.dialog} role="dialog" aria-label={title} data-home-text-dialog>
        <h2 class={styles.title}>{title}</h2>
        <input
          ref={input}
          key={openKey}
          class={styles.field}
          type="text"
          dir="auto"
          autoComplete="off"
          enterKeyHint={enterKeyHint}
          maxLength={maxLength}
          defaultValue={defaultValue}
          placeholder={placeholder}
          aria-label={fieldLabel}
        />
        <p class={styles.hint}>{hint}</p>
      </div>
    </>
  );
};
