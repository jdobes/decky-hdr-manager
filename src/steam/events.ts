/** Feeds Steam's game, display and power events into the controller. */
import type { HdrController } from "../controller";

/** How long Steam's running-app list may lag behind a lifetime notification. */
export const RUNNING_LIST_DELAY = 1000;

/**
 * Launch events carry a game ID. For Steam games it equals the app ID; non-Steam
 * shortcuts use a 64-bit ID with the app ID in the upper half.
 */
export function gameIdToAppId(gameId: string): string {
  const id = BigInt(gameId);
  return (id > 0xffffffffn ? id >> 32n : id).toString();
}

export function watchSteam(controller: HdrController, log: (message: string) => void): () => void {
  const client = (globalThis as any).SteamClient;
  const registrations: { unregister(): void }[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();

  // Each in its own try: a Steam update removing one shouldn't take the others with it.
  const watch = (what: string, register: () => { unregister(): void }) => {
    try {
      registrations.push(register());
    } catch (e) {
      log(`Couldn't watch ${what}: ${e}`);
    }
  };

  watch("game launches", () =>
    client.Apps.RegisterForGameActionStart((actionId: number, gameId: string, action: string) => {
      if (action === "LaunchApp") void controller.launchStarted(actionId, gameIdToAppId(gameId));
    }),
  );
  watch("launch results", () =>
    client.Apps.RegisterForGameActionEnd((actionId: number) => controller.launchEnded(actionId)),
  );
  watch("running games", () =>
    client.GameSessions.RegisterForAppLifetimeNotifications((n: { unAppID: number; bRunning: boolean }) => {
      if (n.unAppID) {
        void (n.bRunning ? controller.appStarted(String(n.unAppID)) : controller.appStopped(String(n.unAppID)));
        return;
      }
      const timer = setTimeout(() => {
        timers.delete(timer);
        void controller.syncRunning();
      }, RUNNING_LIST_DELAY);
      timers.add(timer);
    }),
  );
  watch("display changes", () =>
    client.System.DisplayManager.RegisterForStateChanges(() => void controller.displayChanged()),
  );
  watch("resume from sleep", () => {
    const onResume = () => void controller.resume();
    return client.System.RegisterForOnResumeFromSuspend
      ? client.System.RegisterForOnResumeFromSuspend(onResume)
      : client.User.RegisterForResumeSuspendedGamesProgress(onResume);
  });

  return () => {
    registrations.forEach((r) => r.unregister());
    timers.forEach(clearTimeout);
  };
}
