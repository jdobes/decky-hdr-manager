import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TIMING } from "../src/controller";
import type { Profile } from "../src/settings";
import { exit, launch, LCD, makeWorld, MONITOR, OLED, plug, SDR, settled, started, TV, wait, World } from "./world";

const ON: Profile = { hdr: true, name: "HDR game" };
const OFF: Profile = { hdr: false, name: "SDR game" };
const profiles = { "10": ON, "20": OFF };

const worlds: World[] = [];
const world = (...args: Parameters<typeof makeWorld>) => {
  const w = makeWorld(...args);
  worlds.push(w);
  return w;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  worlds.splice(0).forEach((w) => w.controllers.forEach((c) => c.dispose()));
  vi.useRealTimers();
});

describe("games", () => {
  it("applies a profile when the launch starts, after saving what to restore", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);

    await c.launchStarted(1, "10");

    expect(w.writes).toEqual([true]);
    expect(w.restoreAtWrite).toEqual([{ [TV.key]: false }]);
  });

  it.each([
    ["on", "10", false],
    ["off", "20", true],
  ])("turns HDR %s for one game and puts it back afterwards", async (_, appId, before) => {
    const w = world({ hdr: before, saved: { profiles } });
    const c = await started(w);
    await launch(w, c, appId);
    await wait();
    expect(w.hdr).toBe(!before);

    await exit(w, c, appId);

    expect(w.hdr).toBe(before);
    expect(w.stored.restore).toEqual({});
  });

  it("restores on a quick exit, before Steam's setting has caught up", async () => {
    const w = world({ saved: { profiles } });
    w.writeDelay = TIMING.write / 2;
    const c = await started(w);
    await launch(w, c, "10");

    await exit(w, c, "10");
    await wait();

    expect(w.writes).toEqual([true, false]);
    expect(w.hdr).toBe(false);
  });

  it("writes and saves nothing when HDR already matches", async () => {
    const w = world({ hdr: true, saved: { profiles } });
    const c = await started(w);

    await launch(w, c, "10");
    await exit(w, c, "10");

    expect(w.writes).toEqual([]);
    expect(w.saveCount).toBe(0);
    expect(w.hdr).toBe(true);
  });

  it.each([false, true])("never touches HDR for a game without a profile (HDR %s)", async (hdr) => {
    const w = world({ hdr, saved: { profiles } });
    const c = await started(w);

    await launch(w, c, "99");
    await wait();
    await exit(w, c, "99");

    expect(w.writes).toEqual([]);
  });

  it("restores when a launch never produces a running game", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await c.launchStarted(1, "10");

    c.launchEnded(1);
    await wait(TIMING.launchGrace - 1);
    expect(w.hdr).toBe(true);
    await wait(2);

    expect(w.hdr).toBe(false);
  });

  it("keeps a game that shows up in the running list during the grace period", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await c.launchStarted(1, "10");
    c.launchEnded(1);

    w.running.push("10");
    await wait(TIMING.launchGrace + 1);

    expect(w.hdr).toBe(true);
  });

  it("doesn't drop a launching game when another app's event triggers a sync", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await c.launchStarted(1, "10");

    await c.syncRunning();

    expect(w.hdr).toBe(true);
  });

  it("follows the game launched last", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await launch(w, c, "99");
    await wait();
    expect(w.hdr).toBe(false);

    await exit(w, c, "99");
    expect(w.hdr).toBe(true);

    await exit(w, c, "10");
    expect(w.hdr).toBe(false);
  });

  it("switches between two games with opposite profiles", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await launch(w, c, "20");
    await wait();
    expect(w.hdr).toBe(false);

    await exit(w, c, "20");
    expect(w.hdr).toBe(true);

    await exit(w, c, "10");
    expect(w.hdr).toBe(false);
    expect(w.stored.restore).toEqual({});
  });

  it("finds games that stopped without saying which", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();

    w.running = [];
    await c.syncRunning();

    expect(w.hdr).toBe(false);
  });
});

describe("Steam's own HDR toggle", () => {
  it.each([
    ["during an override", false, "10"],
    ["when the profile already matched", true, "10"],
  ])("keeps the user's choice %s", async (_, before, appId) => {
    const w = world({ hdr: before, saved: { profiles } });
    const c = await started(w);
    await launch(w, c, appId);
    await wait();

    w.toggle(false);
    await exit(w, c, appId);

    expect(w.hdr).toBe(false);
    expect(w.stored.restore).toEqual({});
    expect(w.stored.profiles[appId]).toEqual(ON);
  });

  it("isn't overruled by later events, only by the next launch", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();
    w.toggle(false);

    await c.resume();
    await settled();
    expect(w.hdr).toBe(false);
    expect(c.snapshot().game?.paused).toBe(true);

    await exit(w, c, "10");
    await launch(w, c, "10");
    expect(w.hdr).toBe(true);
  });

  it("doesn't count if switched back before anything happens", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();

    w.toggle(false);
    w.toggle(true);
    await exit(w, c, "10");

    expect(w.hdr).toBe(false);
  });

  it("is restored to after the next game's override", async () => {
    const w = world({ saved: { profiles: { "10": ON, "30": ON } } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();
    w.toggle(false);

    await launch(w, c, "30");
    await wait();
    expect(w.hdr).toBe(true);
    await exit(w, c, "30");

    expect(w.hdr).toBe(false);
  });

  it("shows as paused straight away, without acting on it yet", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();

    w.toggle(false);
    expect(c.snapshot()).toMatchObject({ hdr: false, game: { paused: true } });

    w.toggle(true);
    expect(c.snapshot().game?.paused).toBe(false);
    await exit(w, c, "10");
    expect(w.hdr).toBe(false);
  });

  it("is never written to outside of games", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);

    w.toggle(true);
    await wait();
    await c.resume();
    await settled();

    expect(w.hdr).toBe(true);
    expect(w.writes).toEqual([]);
  });
});

describe("displays without an HDR toggle", () => {
  it.each([
    ["Steam Deck OLED's own screen", OLED, "internal"],
    ["Steam Deck LCD's own screen", LCD, "internal-no-hdr"],
    ["an external SDR monitor", SDR, "no-hdr"],
    ["an unreadable display state", null, "unknown"],
  ] as const)("leaves %s alone", async (_, display, reason) => {
    const w = world({ display, hdr: true, saved: { profiles } });
    const c = await started(w);

    await launch(w, c, "20");
    await wait();
    expect(c.snapshot().inactive).toBe(reason);
    await exit(w, c, "20");
    c.dispose();

    expect(w.writes).toEqual([]);
    expect(w.saveCount).toBe(0);
  });

  it("tries the display again at the next game event", async () => {
    const w = world({ display: null, saved: { profiles } });
    const c = await started(w);

    w.display = TV;
    w.values[TV.key] = false;
    await launch(w, c, "10");

    expect(w.hdr).toBe(true);
  });

  it("leaves HDR alone until Steam's setting can be read", async () => {
    const w = world({ saved: { profiles } });
    delete w.values[TV.key];
    const c = await started(w);
    await c.launchStarted(1, "10");
    expect(c.snapshot().inactive).toBe("hdr-unreadable");
    expect(w.writes).toEqual([]);

    w.values[TV.key] = false;
    await c.appStarted("10");

    expect(w.hdr).toBe(true);
  });

  it("still lets profiles be edited", async () => {
    const w = world({ display: OLED });
    const c = await started(w);

    await c.setProfile("10", true, "HDR game");

    expect(w.stored.profiles["10"]).toEqual(ON);
    expect(w.writes).toEqual([]);
  });
});

describe("docking", () => {
  it("applies the running game's profile after docking, and restores on exit", async () => {
    const w = world({ display: OLED, hdr: true, saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");

    await plug(w, c, TV, false);
    expect(w.hdr).toBe(true);

    await wait();
    await exit(w, c, "10");
    expect(w.hdr).toBe(false);
  });

  it("writes nothing after undocking, and restores the TV once it's back", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();

    await plug(w, c, OLED, true);
    await exit(w, c, "10");
    expect(w.writes).toEqual([true]);
    expect(w.stored.restore).toEqual({ [TV.key]: false });

    await plug(w, c, TV);
    expect(w.hdr).toBe(false);
    expect(w.stored.restore).toEqual({});
  });

  it("doesn't take the new display's value for a toggle if it arrives before the display event", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();

    w.display = OLED;
    w.values[OLED.key] = false;
    await c.appStarted("10");
    await settled();

    expect(c.snapshot().game?.paused).toBe(false);
    expect(w.stored.restore).toEqual({ [TV.key]: false });
  });

  it("applies the profile again if the TV comes back with the old value", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();
    await plug(w, c, OLED, true);

    w.values[TV.key] = false;
    await plug(w, c, TV);

    expect(w.hdr).toBe(true);
    expect(w.stored.restore).toEqual({ [TV.key]: false });
  });

  it("waits for the last of several quick display changes", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();
    w.display = OLED;
    w.values[OLED.key] = true;
    await c.displayChanged();

    // The second change arrives while the first one is still being checked.
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    const read = w.readGate;
    w.readGate = () => slow;
    await wait(TIMING.settle);
    w.readGate = read;
    w.display = MONITOR;
    w.values[MONITOR.key] = false;
    await c.displayChanged();
    release();
    await wait(TIMING.settle / 2);

    expect(c.snapshot().inactive).toBe("switching");
    await settled();
    expect(w.hdr).toBe(true);
    expect(w.stored.restore).toEqual({ [TV.key]: false, [MONITOR.key]: false });
  });
});

describe("restarts and unloading", () => {
  const crashed = { profiles, restore: { [TV.key]: false } };

  it("restores HDR if Steam restarted and the game is gone", async () => {
    const w = world({ hdr: true, saved: crashed });

    await started(w);

    expect(w.hdr).toBe(false);
    expect(w.stored.restore).toEqual({});
  });

  it("keeps the profile if the game is still running", async () => {
    const w = world({ hdr: true, saved: crashed });
    w.running = ["10"];

    const c = await started(w);

    expect(w.writes).toEqual([]);
    await exit(w, c, "10");
    expect(w.hdr).toBe(false);
  });

  it("restores when unloaded", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();

    c.dispose();
    await wait();

    expect(w.hdr).toBe(false);
    expect(w.stored.restore).toEqual({});
  });

  it("doesn't undo the user's toggle when unloaded", async () => {
    const w = world({ hdr: true, saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "20");
    await wait();
    w.toggle(true);

    c.dispose();

    expect(w.writes).toEqual([false]);
  });

  it("changes nothing when the settings can't be loaded", async () => {
    const w = world({ saved: crashed, hdr: true });
    w.loadFails = true;
    const c = await started(w);

    await launch(w, c, "20");
    await c.setProfile("20", true, "x");

    expect(c.snapshot().inactive).toBe("load-failed");
    expect(w.writes).toEqual([]);
    expect(w.stored.profiles).toEqual(profiles);
  });
});

describe("editing profiles", () => {
  it("applies changes to the running game immediately", async () => {
    const w = world();
    const c = await started(w);
    await launch(w, c, "10");

    await c.setProfile("10", true, "HDR game");
    expect(w.hdr).toBe(true);

    await c.setProfile("10", false, "HDR game");
    expect(w.hdr).toBe(false);
    expect(w.stored.restore).toEqual({});

    await c.setProfile("10", true, "HDR game");
    await wait();
    await c.removeProfile("10");
    expect(w.hdr).toBe(false);
    expect(w.stored.profiles).toEqual({});
  });

  it("lets an edit made just after resume win over an earlier toggle", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();
    w.toggle(false);
    await c.resume();

    await c.setProfile("10", true, "HDR game");
    await settled();

    expect(w.hdr).toBe(true);
    expect(c.snapshot().game?.paused).toBe(false);
  });

  it("resumes a game paused by the Steam toggle", async () => {
    const w = world({ saved: { profiles } });
    const c = await started(w);
    await launch(w, c, "10");
    await wait();
    w.toggle(false);

    await c.setProfile("10", true, "HDR game");

    expect(w.hdr).toBe(true);
    expect(c.snapshot().game?.paused).toBe(false);
  });
});
