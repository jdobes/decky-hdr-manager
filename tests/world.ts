/** A pretend Steam: displays with their own HDR value, running games and a settings file. */
import { vi } from "vitest";

import { DisplayInfo, HdrController, TIMING } from "../src/controller";
import { emptySettings, Settings } from "../src/settings";

export const TV: DisplayInfo = { key: "Living room TV", name: "Living room TV", internal: false, hdrCapable: true };
export const MONITOR: DisplayInfo = { key: "Desk monitor", name: "Desk monitor", internal: false, hdrCapable: true };
export const OLED: DisplayInfo = { key: "Deck OLED", name: "Deck OLED", internal: true, hdrCapable: true };
export const LCD: DisplayInfo = { key: "Deck LCD", name: "Deck LCD", internal: true, hdrCapable: false };
export const SDR: DisplayInfo = { key: "Old monitor", name: "Old monitor", internal: false, hdrCapable: false };

export function makeWorld(options: { display?: DisplayInfo | null; hdr?: boolean; saved?: Partial<Settings> } = {}) {
  const world = {
    display: options.display === undefined ? TV : options.display,
    values: {} as Record<string, boolean | undefined>,
    running: [] as string[],
    stored: { ...emptySettings(), ...options.saved } as Settings,
    writes: [] as boolean[],
    /** The restore entries on disk at the moment of each write. */
    restoreAtWrite: [] as Record<string, boolean>[],
    /** How long Steam takes to apply a write; null means it never does. */
    writeDelay: 0 as number | null,
    loadFails: false,
    saveCount: 0,
    /** Lets a test hold back the answer to a display query. */
    readGate: async () => {},
    controllers: [] as HdrController[],

    get hdr(): boolean | undefined {
      return this.display ? this.values[this.display.key] : undefined;
    },
    /** The user flips Steam's own HDR toggle. */
    toggle(on: boolean) {
      this.values[this.display!.key] = on;
    },

    make(): HdrController {
      const controller = new HdrController({
        readHdr: () => world.hdr,
        writeHdr: (on) => {
          const key = world.display!.key;
          world.writes.push(on);
          world.restoreAtWrite.push({ ...world.stored.restore });
          if (world.writeDelay === 0) world.values[key] = on;
          else if (world.writeDelay !== null) setTimeout(() => (world.values[key] = on), world.writeDelay);
          return Promise.resolve(true);
        },
        readDisplay: async () => {
          const answer = world.display;
          await world.readGate();
          return answer;
        },
        getRunningApps: () => [...world.running],
        load: async () => {
          if (world.loadFails) throw new Error("backend not ready");
          return structuredClone(world.stored);
        },
        save: async (settings) => {
          world.saveCount++;
          world.stored = settings;
        },
        log: () => {},
      });
      world.controllers.push(controller);
      return controller;
    },
  };
  if (world.display) world.values[world.display.key] = options.hdr ?? false;
  return world;
}

export type World = ReturnType<typeof makeWorld>;

/** By default, long enough for Steam's setting to reflect any write. */
export const wait = (ms: number = TIMING.write + 1) => vi.advanceTimersByTimeAsync(ms);

export const settled = () => wait(TIMING.settle + 1);

export async function started(world: World): Promise<HdrController> {
  const controller = world.make();
  await controller.start();
  await wait();
  return controller;
}

export async function launch(world: World, controller: HdrController, appId: string, actionId = Number(appId)) {
  await controller.launchStarted(actionId, appId);
  world.running.push(appId);
  await controller.appStarted(appId);
  controller.launchEnded(actionId);
}

export async function exit(world: World, controller: HdrController, appId: string) {
  world.running = world.running.filter((id) => id !== appId);
  await controller.appStopped(appId);
  await wait();
}

/** Switches to another display, which brings its own HDR value along. */
export async function plug(world: World, controller: HdrController, display: DisplayInfo, hdr?: boolean) {
  world.display = display;
  world.values[display.key] ??= hdr ?? false;
  await controller.displayChanged();
  await settled();
}
