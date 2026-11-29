import { useMemo } from "preact/hooks";

import { useStore, useStoreSelector } from "../shared/hooks/useStore";
import { isDateVisible } from "../shared/time/clockVisibility";

import { useSettingsEnvironment } from "./hooks/useSettingsEnvironment";
import { useSettingsNavigation } from "./hooks/useSettingsNavigation";
import { SettingsDrawer } from "./layout/SettingsDrawer/SettingsDrawer";
import { AboutSettings } from "./sections/AboutSettings/AboutSettings";
import { AppearanceSettings } from "./sections/AppearanceSettings";
import { FoldersSettings } from "./sections/apps/FoldersSettings/FoldersSettings";
import { HiddenAppsSettings } from "./sections/apps/HiddenAppsSettings/HiddenAppsSettings";
import { HomeAppsSettings } from "./sections/apps/HomeAppsSettings/HomeAppsSettings";
import { WatcherSettings } from "./sections/apps/WatcherSettings/WatcherSettings";
import { WebLinksSettings } from "./sections/apps/WebLinksSettings/WebLinksSettings";
import { ColourPicker } from "./sections/backgrounds/ColourPicker/ColourPicker";
import { BackgroundSettings } from "./sections/BackgroundSettings/BackgroundSettings";
import { ClockSettings } from "./sections/ClockSettings";
import { DataSettings } from "./sections/DataSettings/DataSettings";
import { IconSettings } from "./sections/IconSettings/IconSettings";
import { InputSettings } from "./sections/inputs/InputSettings";
import { LanguageSettings } from "./sections/LanguageSettings";

export const SettingsContent = ({ active, openedAt }: { active: boolean; openedAt: number }) => {
  const { settings: store, inventory, services, actions, view, drawer } = useSettingsEnvironment();
  // Opened from "Change icon" on Home: that entry's picture comes first in Apps.
  const choosingIcon = useStoreSelector(drawer, (state) => state.iconTarget !== undefined);
  const { colourPicker } = useStore(view);
  const settings = useStore(store);
  const { apps, inputs, continueSources, continueMessage } = useStore(inventory);
  const webGL = useStore(services.backgroundWebGL);
  const animated = services.backgrounds.some(
    (background) =>
      background.id === settings.background &&
      Boolean(background.anim) &&
      (!background.requiresWebGL || webGL !== false),
  );
  const locationLabel = settings.weatherLocation?.label || settings.weatherLocation?.name;
  useSettingsNavigation(active, {
    apps,
    hiddenApps: settings.hiddenApps,
    folders: settings.folders,
    inputs,
    continueSources,
    continueMessage,
    continueEnabled: settings.continueWatching,
    animated,
    homeLayout: settings.homeLayout,
    locationLabel,
    weatherEnabled: settings.showWeather,
    timeEnabled: settings.showTime,
    dateEnabled: isDateVisible(settings),
    hdmiExceptionsEnabled: settings.hideDisconnectedHdmi,
  });
  const homeApps = useMemo(
    () => (
      <HomeAppsSettings
        home={settings.home}
        apps={apps}
        actions={actions}
        active={active}
        describeApp={services.describeApp}
        config={services.config}
        inputs={inputs}
        inputNames={settings.inputNames}
        webLinks={settings.webLinks}
        hiddenApps={settings.hiddenApps}
        folders={settings.folders}
      />
    ),
    [
      settings.home,
      settings.folders,
      settings.hiddenApps,
      settings.inputNames,
      settings.webLinks,
      apps,
      inputs,
      actions,
      active,
      services,
    ],
  );
  const icons = <IconSettings active={active} apps={apps} />;
  // Moving through the side menu changes only the drawer state. The same pane elements then reach the drawer, so
  // Preact does not render every section again for each remote press.
  const panes = useMemo(
    () => ({
      appearance: <AppearanceSettings settings={settings} actions={actions} />,
      apps: (
        <>
          {choosingIcon ? icons : null}
          <WatcherSettings active={active} />
          {homeApps}
          <FoldersSettings actions={actions} folders={settings.folders} homeInitialized={settings.homeInitialized} />
          <WebLinksSettings actions={actions} links={settings.webLinks} />
          <HiddenAppsSettings
            actions={actions}
            apps={apps}
            describeApp={services.describeApp}
            hiddenApps={settings.hiddenApps}
          />
          {choosingIcon ? null : icons}
        </>
      ),
      wallpaper: (
        <BackgroundSettings
          settings={settings}
          actions={actions}
          config={services.config}
          backgrounds={services.backgrounds}
          webGL={webGL}
        />
      ),
      status: <ClockSettings settings={settings} actions={actions} clock={services.clock} openedAt={openedAt} />,
      sources: <InputSettings settings={settings} actions={actions} inputs={inputs} />,
      language: <LanguageSettings language={settings.language} />,
      data: <DataSettings active={active} />,
      about: <AboutSettings active={active} />,
    }),
    // The other values that the panes read are stable for the life of Settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, apps, inputs, settings, webGL, homeApps, choosingIcon, openedAt, actions, services],
  );
  return (
    <>
      <div hidden={Boolean(colourPicker)}>
        <SettingsDrawer panes={panes} />
      </div>
      {active && colourPicker ? <ColourPicker draft={colourPicker} /> : null}
    </>
  );
};
