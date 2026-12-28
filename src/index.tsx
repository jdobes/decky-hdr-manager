import { callable, definePlugin } from "@decky/api";
import { Router, staticClasses } from "@decky/ui";
import { FaSun } from "react-icons/fa";

import { HdrController } from "./controller";
import { Panel } from "./panel";
import type { Settings } from "./settings";
import { readDisplay } from "./steam/display";
import { watchSteam } from "./steam/events";
import { readHdr, writeHdr } from "./steam/hdr";

const loadSettings = callable<[], unknown>("load_settings");
const saveSettings = callable<[settings: Settings], boolean>("save_settings");
const backendLog = callable<[message: string], void>("log");

const log = (message: string) => {
  console.log(`[HDR Manager] ${message}`);
  backendLog(message).catch(() => {});
};

const getRunningApps = (): string[] => ((Router as any)?.RunningApps ?? []).map((app: any) => String(app.appid));

const getAppName = (appId: string): string =>
  (globalThis as any).appStore?.GetAppOverviewByAppID(Number(appId))?.display_name ?? appId;

const getIconUrl = (appId: string): string | undefined => {
  try {
    const store = (globalThis as any).appStore;
    const overview = store?.GetAppOverviewByAppID(Number(appId));
    return (overview && store.GetIconURLForApp(overview)) || undefined;
  } catch {
    return undefined;
  }
};

export default definePlugin(() => {
  const controller = new HdrController({
    readHdr,
    writeHdr,
    readDisplay,
    getRunningApps,
    load: loadSettings,
    save: async (settings) => {
      if (!(await saveSettings(settings))) throw new Error("the backend couldn't write the file");
    },
    log,
  });
  const unwatch = watchSteam(controller, log);
  void controller.start();

  return {
    name: "HDR Manager",
    titleView: <div className={staticClasses.Title}>HDR Manager</div>,
    content: <Panel controller={controller} getAppName={getAppName} getIconUrl={getIconUrl} />,
    icon: <FaSun />,
    onDismount() {
      unwatch();
      controller.dispose();
    },
  };
});
