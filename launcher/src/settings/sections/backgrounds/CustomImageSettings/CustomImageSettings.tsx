// Q65B fork: Settings › Wallpaper › Personal image. Import from a phone/computer, a web address or USB;
// preview; brightness, blur and fit; reset. All images stay in the app's private folder on the TV.
import { Fragment } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type { UsbImage, WallpaperServiceState } from "../../../../platform/tizen/createWallpaperPlatform";
import { WALLPAPER_BLUR, WALLPAPER_BRIGHTNESS } from "../../../../services/preferences/normalizeSettings";
import type { MessageKey } from "../../../../shared/i18n/catalogues";
import { useTranslation } from "../../../../shared/i18n/useTranslation";
import { VIDEO_RETRY_EVENT, videoTrial } from "../../../../shared/wallpaper/videoTrial";
import {
  followWallpaper,
  isVideoWallpaper,
  waitForRequest,
  WALLPAPER_LIMITS,
  type WallpaperWait,
} from "../../../../shared/wallpaper/wallpaperFiles";
import { ChoiceGroup } from "../../../components/ChoiceGroup";
import { ChoiceOption } from "../../../components/ChoiceOption/ChoiceOption";
import { ControlGroup } from "../../../components/ControlGroup/ControlGroup";
import { SettingsField } from "../../../components/SettingsField/SettingsField";
import { SettingsHint } from "../../../components/SettingsHint/SettingsHint";
import { SettingsSlider } from "../../../components/SettingsSlider/SettingsSlider";
import { SettingsTextInput } from "../../../components/SettingsTextInput/SettingsTextInput";
import { useSettingsEnvironment } from "../../../hooks/useSettingsEnvironment";
import type { SettingsSectionProps } from "../../../types";

import styles from "./CustomImageSettings.module.css";
import { ResultMessage } from "./ResultMessage";

const POLL_MS = 2000;
// The columns of ControlGroup.
const USB_COLUMNS = 3;
// One control starts and cancels the import, so its focus key, and with it the highlight, stays.
const IMPORT_KEY = "custom-image:import";
// The settings field whose action the user last used; its results are shown there.
type MessageField = "current" | "device" | "url" | "usb";
const FIT_OPTIONS = [
  { value: "cover", labelKey: "wallpaperImage.fitCover" },
  { value: "contain", labelKey: "wallpaperImage.fitContain" },
  { value: "fill", labelKey: "wallpaperImage.fitFill" },
  { value: "center", labelKey: "wallpaperImage.fitCenter" },
] as const;

interface Props extends SettingsSectionProps {
  active: boolean;
}

export const CustomImageSettings = ({ settings, actions, active }: Props) => {
  const { t } = useTranslation();
  const { services, navigation } = useSettingsEnvironment();
  const wallpaper = services.wallpaper;
  const [state, setState] = useState<WallpaperServiceState | null>(null);
  const [message, setMessage] = useState<MessageKey | null>(null);
  const [messageField, setMessageField] = useState<MessageField>("current");
  const [address, setAddress] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [usb, setUsb] = useState<readonly UsbImage[] | null>(null);
  // The USB file last chosen: its result is shown right under it, because the list can be long.
  const [chosenPath, setChosenPath] = useState<string | null>(null);
  const resets = useRef(0);
  const importAsked = useRef(false);
  const left = useRef(false);
  // Only an import or download started here may replace the wallpaper. A ref, so that a reply arriving before
  // the next render already sees a newer request or the end of the wait.
  const wait = useRef<WallpaperWait | null>(null);
  const image = settings.customImage;
  const savedFile = image?.file;
  // A backup transfer uses the same server; this panel shows and stops only its own page.
  const session = state?.import && (state.import.kind || "picture") === "picture" ? state.import : null;

  // Apply a picture received for a request started here, or report that one failed.
  const follow = useCallback(
    (next: WallpaperServiceState | null) => {
      const step = followWallpaper(wait.current, next, savedFile);
      wait.current = step.wait;
      if (step.apply) {
        actions.setCustomImage(step.apply);
        setMessage("wallpaperImage.received");
      } else if (step.failed) {
        setMessage("wallpaperImage.failed");
      }
    },
    [actions, savedFile],
  );
  const started = (next: WallpaperServiceState | null, request: number | null | undefined) => {
    setState(next);
    if (request === null || request === undefined) {
      setMessage("wallpaperImage.unavailable");
      return;
    }
    wait.current = waitForRequest(wait.current, request);
    follow(next);
  };

  // Follow the service while a download or an upload is in progress.
  useEffect(() => {
    if (!active) {
      return;
    }
    let stopped = false;
    let timer: number | undefined;
    const poll = () =>
      wallpaper.call("state", {}, (next) => {
        if (stopped) {
          return;
        }
        setState(next);
        follow(next);
        if (next && (next.busy || next.import)) {
          timer = window.setTimeout(poll, POLL_MS);
        }
      });
    poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [active, wallpaper, follow, state?.busy, state?.import?.pin]);
  useEffect(() => {
    navigation.invalidate();
  }, [navigation, state?.import, usb, image, message, messageField]);
  // Leaving the panel ends its wait, so an import that it opened could only accept a picture and leave it unused.
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (importAsked.current) {
        wallpaper.call("import/stop", {}, () => undefined);
      }
    };
  }, [wallpaper]);

  // A reply or a copy that started before a reset must not undo it.
  const unlessReset = <Value,>(done: (value: Value) => void, otherwise?: (value: Value) => void) => {
    const startedAt = resets.current;
    return (value: Value) => (resets.current === startedAt ? done : otherwise)?.(value);
  };
  // Tells the service which picture is in use, so that receiving another one does not delete it.
  const keepCurrent = (): Record<string, string> => (image ? { keep: image.file } : {});
  const startImport = () => {
    setMessageField("device");
    setMessage(null);
    wallpaper.address(setAddress);
    importAsked.current = true;
    const reply = unlessReset((next: WallpaperServiceState | null) => started(next, next?.import?.request));
    wallpaper.call("import/start", keepCurrent(), (next) => {
      if (left.current) {
        // The panel was left before the reply: the import may have opened after the request to close it.
        wallpaper.call("import/stop", {}, () => undefined);
      } else {
        reply(next);
      }
    });
  };
  const download = () => {
    setMessageField("url");
    setMessage("wallpaperImage.downloading");
    // A download refused at once has already ended in the reply; its number still identifies the failure.
    wallpaper.call(
      "download",
      { url, ...keepCurrent() },
      unlessReset((next) => started(next, next?.request)),
    );
  };
  const findUsb = () => {
    setMessageField("usb");
    setChosenPath(null);
    setMessage("wallpaperImage.searching");
    wallpaper.listUsb((found) => {
      setUsb(found);
      setMessage(found.length ? null : "wallpaperImage.noUsb");
    });
  };
  // The USB picture replaces every other one, so nothing received later for an earlier request may be applied.
  const chooseUsb = (file: UsbImage) => {
    setMessageField("usb");
    setMessage(null);
    setChosenPath(file.path);
    wait.current = null;
    if (session) {
      wallpaper.call("import/stop", {}, setState);
    }
    wallpaper.copyFromUsb(
      file,
      unlessReset(
        (copied) => {
          if (copied) {
            actions.setCustomImage(copied);
            setMessage("wallpaperImage.received");
          } else {
            setMessage("wallpaperImage.failed");
          }
        },
        (copied) => {
          if (copied) {
            wallpaper.removeFile(copied.file);
          }
        },
      ),
    );
  };
  const stopImport = () => {
    setMessageField("device");
    setMessage(null);
    wallpaper.call("import/stop", {}, setState);
  };
  const applyStoredImage = (picture: NonNullable<typeof image>) => {
    // "Use as wallpaper" removes itself: first move the highlight to a control that stays and deletes nothing.
    navigation.select(IMPORT_KEY);
    // Choosing a video again gives one that was set aside another try.
    videoTrial(window).reset();
    actions.setCustomImage(picture);
  };
  const playAgain = () => {
    videoTrial(window).reset();
    window.dispatchEvent(new Event(VIDEO_RETRY_EVENT));
  };
  // Ends the wait too: nothing sent or downloaded before the reset may bring a picture back.
  const reset = () => {
    // "Delete image" removes itself: first move the highlight to a control that stays.
    navigation.select(IMPORT_KEY);
    resets.current += 1;
    wait.current = null;
    wallpaper.call("delete", {}, (next) => {
      setState(next);
      if (!next) {
        wallpaper.removeFiles();
      }
    });
    actions.clearCustomImage();
    setMessageField("current");
    setMessage("wallpaperImage.restored");
  };
  const result = (field: MessageField) =>
    message && field === messageField ? <ResultMessage text={t(message)} /> : undefined;
  const currentResult = result("current");
  const video = !!image && isVideoWallpaper(image.file);
  const usbResult = result("usb");
  const chosen = usb ? usb.findIndex((file) => file.path === chosenPath) : -1;
  // The result takes a whole grid row after the row of the chosen file, so that no button changes column.
  // The first button of the grid is "Find files on USB", before the files.
  const rowEnd = (Math.floor((chosen + 1) / USB_COLUMNS) + 1) * USB_COLUMNS - 1;
  const resultAfter = chosen < 0 ? -1 : Math.min(rowEnd, usb?.length ?? 0) - 1;
  const expires = session ? new Date(session.expiresAt).toTimeString().slice(0, 5) : "";

  return (
    <div id="custom-image">
      <SettingsField
        title={t("wallpaperImage.current")}
        description={image ? undefined : t("wallpaperImage.none")}
        details={
          image || currentResult ? (
            <>
              {currentResult}
              {video ? <SettingsHint>{t("wallpaperImage.videoCurrent")}</SettingsHint> : null}
              {image && !video ? <img class={styles.preview} src={image.uri} alt="" data-wallpaper-preview /> : null}
            </>
          ) : undefined
        }
      >
        <ControlGroup id="custom-image-actions">
          {image && settings.background !== "custom-image" ? (
            <ChoiceOption id="custom-image:use" inline fill onSelect={() => applyStoredImage(image)}>
              {t("wallpaperImage.use")}
            </ChoiceOption>
          ) : null}
          {video && settings.background === "custom-image" ? (
            <ChoiceOption id="custom-image:replay" inline fill onSelect={playAgain}>
              {t("wallpaperImage.playAgain")}
            </ChoiceOption>
          ) : null}
          {image ? (
            <ChoiceOption id="custom-image:reset" inline fill onSelect={reset}>
              {t("wallpaperImage.reset")}
            </ChoiceOption>
          ) : null}
        </ControlGroup>
      </SettingsField>
      <SettingsField
        title={t("wallpaperImage.fromDevice")}
        description={t("wallpaperImage.fromDeviceHint")}
        details={result("device")}
      >
        <ControlGroup id="custom-image-import">
          <ChoiceOption id={IMPORT_KEY} inline fill onSelect={session ? stopImport : startImport}>
            {t(session ? "wallpaperImage.importStop" : "wallpaperImage.importStart")}
          </ChoiceOption>
        </ControlGroup>
      </SettingsField>
      {session ? (
        <SettingsHint class={styles.import} data-wallpaper-import>
          {t("wallpaperImage.importOpen", {
            address: "http://" + (address || t("wallpaperImage.tvAddress")) + ":" + session.port,
            pin: session.pin,
            time: expires,
          })}
        </SettingsHint>
      ) : null}
      <SettingsField
        title={t("wallpaperImage.fromUrl")}
        description={t("wallpaperImage.fromUrlHint")}
        details={result("url")}
      >
        <SettingsTextInput
          focusKey="custom-image-url"
          value={url}
          maxLength={WALLPAPER_LIMITS.MAX_URL_LENGTH}
          placeholder={t("dock.webUrlPlaceholder")}
          label={t("wallpaperImage.fromUrl")}
          onCommit={setUrl}
        />
        <ControlGroup id="custom-image-download">
          <ChoiceOption id="custom-image:download" inline fill disabled={!url || state?.busy} onSelect={download}>
            {t("wallpaperImage.download")}
          </ChoiceOption>
        </ControlGroup>
      </SettingsField>
      <SettingsField title={t("wallpaperImage.fromUsb")} details={chosen < 0 ? usbResult : undefined}>
        <div class={styles.usbFiles}>
          <ControlGroup id="custom-image-usb">
            <ChoiceOption id="custom-image:usb" inline fill onSelect={findUsb}>
              {t("wallpaperImage.findUsb")}
            </ChoiceOption>
            {(usb || []).map((file, index) => (
              <Fragment key={file.path}>
                <ChoiceOption id={"custom-image:usb:" + file.path} inline truncate onSelect={() => chooseUsb(file)}>
                  {file.name}
                </ChoiceOption>
                {index === resultAfter && usbResult ? (
                  // Not a div: the rules for the trailing buttons count only the buttons.
                  <section class={styles.usbResult}>{usbResult}</section>
                ) : null}
              </Fragment>
            ))}
          </ControlGroup>
        </div>
      </SettingsField>
      <SettingsField title={t("wallpaperImage.brightness")}>
        <SettingsSlider
          focusKey="custom-image-brightness"
          label={t("wallpaperImage.brightness")}
          inline
          unit="%"
          active={active}
          value={settings.wallpaperBrightness}
          min={WALLPAPER_BRIGHTNESS.MIN}
          max={WALLPAPER_BRIGHTNESS.MAX}
          onAdjust={(direction) => actions.adjustWallpaper("wallpaperBrightness", direction)}
        />
      </SettingsField>
      {video ? null : (
        <SettingsField title={t("wallpaperImage.blur")}>
          <SettingsSlider
            focusKey="custom-image-blur"
            label={t("wallpaperImage.blur")}
            inline
            unit="px"
            active={active}
            value={settings.wallpaperBlur}
            min={WALLPAPER_BLUR.MIN}
            max={WALLPAPER_BLUR.MAX}
            onAdjust={(direction) => actions.adjustWallpaper("wallpaperBlur", direction)}
          />
        </SettingsField>
      )}
      <SettingsField title={t("wallpaperImage.fit")} topAligned>
        <ChoiceGroup
          id="custom-image-fit"
          label={t("wallpaperImage.fit")}
          value={settings.wallpaperFit}
          options={FIT_OPTIONS}
          onSelect={actions.setWallpaperFit}
        />
      </SettingsField>
    </div>
  );
};
