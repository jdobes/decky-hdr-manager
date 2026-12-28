import { afterEach, describe, expect, it, vi } from "vitest";

import type { HdrController } from "../src/controller";
import { parseSettings } from "../src/settings";
import { parseDisplayState, readDisplay } from "../src/steam/display";
import { gameIdToAppId, RUNNING_LIST_DELAY, watchSteam } from "../src/steam/events";
import { HDR_OFF, HDR_ON, readHdr, writeHdr } from "../src/steam/hdr";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Small protobuf encoder for building test messages.
const varint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) | 128, ...varint(Math.floor(n / 128))]);
const flag = (field: number, value: boolean) => [...varint(field * 8), value ? 1 : 0];
const bytes = (field: number, value: number[]) => [...varint(field * 8 + 2), ...varint(value.length), ...value];
const text = (field: number, value: string) => bytes(field, [...new TextEncoder().encode(value)]);

const display = (o: { name?: string; description?: string; primary?: boolean; enabled?: boolean; internal?: boolean; hdr?: boolean }) =>
  bytes(1, [
    ...varint(1 * 8),
    ...varint(300),
    ...text(2, o.name ?? "HDMI-A-1"),
    ...text(3, o.description ?? ""),
    ...flag(4, o.primary ?? false),
    ...flag(5, o.enabled ?? true),
    ...flag(6, o.internal ?? false),
    ...bytes(11, [...varint(8), 1]),
    ...flag(16, o.hdr ?? false),
    ...bytes(18, [60, 120]),
  ]);

describe("HDR setting", () => {
  it("encodes field 21015 as a bool", () => {
    const expected = (on: boolean) => Buffer.from(flag(21015, on)).toString("base64");
    expect(HDR_ON).toBe(expected(true));
    expect(HDR_OFF).toBe(expected(false));
  });

  it("writes through SteamClient", async () => {
    const SetSetting = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("SteamClient", { Settings: { SetSetting } });

    await writeHdr(true);

    expect(SetSetting).toHaveBeenCalledWith(HDR_ON);
  });

  it("reads Steam's settings store, and reports a missing value as unknown", () => {
    expect(readHdr()).toBeUndefined();
    vi.stubGlobal("settingsStore", { m_ClientSettings: {} });
    expect(readHdr()).toBeUndefined();
    vi.stubGlobal("settingsStore", { m_ClientSettings: { gamescope_hdr_enabled: false } });
    expect(readHdr()).toBe(false);
  });
});

describe("display state", () => {
  it("describes the primary display", () => {
    const state = [
      ...display({ description: "Deck", internal: true, hdr: true }),
      ...display({ description: "Living room TV", primary: true, hdr: true }),
      ...flag(2, true),
    ];

    expect(parseDisplayState(new Uint8Array(state))).toEqual({
      key: "Living room TV",
      name: "Living room TV",
      internal: false,
      hdrCapable: true,
    });
  });

  it("falls back to the enabled display and its connector name", () => {
    const state = [...display({ description: "Off", enabled: false }), ...display({ name: "eDP-1", internal: true })];

    expect(parseDisplayState(new Uint8Array(state))).toMatchObject({ key: "eDP-1", internal: true, hdrCapable: false });
  });

  it("is null without a display and throws on garbage", () => {
    expect(parseDisplayState(new Uint8Array())).toBeNull();
    expect(() => parseDisplayState(new Uint8Array([10, 50, 1]))).toThrow();
  });

  const state = new Uint8Array(display({ description: "TV", primary: true, hdr: true }));

  it.each([
    ["ArrayBuffer", state.slice().buffer],
    ["Uint8Array", state],
    ["base64", Buffer.from(state).toString("base64")],
  ])("accepts a %s reply", async (_, reply) => {
    vi.stubGlobal("SteamClient", { System: { DisplayManager: { GetState: async () => ({ result: 1, reply }) } } });

    expect(await readDisplay()).toMatchObject({ name: "TV", hdrCapable: true });
  });

  it("is unknown without a display manager or on failure", async () => {
    vi.stubGlobal("SteamClient", { System: {} });
    expect(await readDisplay()).toBeNull();
    vi.stubGlobal("SteamClient", { System: { DisplayManager: { GetState: async () => ({ result: 2 }) } } });
    expect(await readDisplay()).toBeNull();
  });
});

describe("game IDs", () => {
  it("keeps Steam app IDs", () => {
    expect(gameIdToAppId("1086940")).toBe("1086940");
  });

  it("extracts the app ID from a non-Steam game ID", () => {
    const appId = 3000000000n;
    expect(gameIdToAppId(((appId << 32n) | 0x02000000n).toString())).toBe("3000000000");
  });
});

describe("Steam events", () => {
  const setup = () => {
    const callbacks: Record<string, (...args: any[]) => void> = {};
    const unregister = vi.fn();
    const register = (name: string) => (callback: (...args: any[]) => void) => {
      callbacks[name] = callback;
      return { unregister };
    };
    vi.stubGlobal("SteamClient", {
      Apps: { RegisterForGameActionStart: register("start"), RegisterForGameActionEnd: register("end") },
      GameSessions: { RegisterForAppLifetimeNotifications: register("lifetime") },
      System: {
        DisplayManager: { RegisterForStateChanges: register("display") },
        RegisterForOnResumeFromSuspend: register("resume"),
      },
    });
    const controller = {
      launchStarted: vi.fn(),
      launchEnded: vi.fn(),
      appStarted: vi.fn(),
      appStopped: vi.fn(),
      syncRunning: vi.fn(),
      displayChanged: vi.fn(),
      resume: vi.fn(),
    };
    const stop = watchSteam(controller as unknown as HdrController, () => {});
    return { callbacks, controller, stop, unregister };
  };

  it("forwards launches, but no other game actions", () => {
    const { callbacks, controller } = setup();

    callbacks.start(1, "10", "LaunchApp", 0);
    callbacks.start(2, "10", "VerifyApp", 0);
    callbacks.end(1);

    expect(controller.launchStarted.mock.calls).toEqual([[1, "10"]]);
    expect(controller.launchEnded).toHaveBeenCalledWith(1);
  });

  it("forwards running games, display changes and resume", () => {
    const { callbacks, controller } = setup();

    callbacks.lifetime({ unAppID: 10, bRunning: true });
    callbacks.lifetime({ unAppID: 10, bRunning: false });
    callbacks.display();
    callbacks.resume();

    expect(controller.appStarted).toHaveBeenCalledWith("10");
    expect(controller.appStopped).toHaveBeenCalledWith("10");
    expect(controller.displayChanged).toHaveBeenCalled();
    expect(controller.resume).toHaveBeenCalled();
  });

  it("syncs the running list for notifications without an app ID", () => {
    vi.useFakeTimers();
    const { callbacks, controller } = setup();

    callbacks.lifetime({ unAppID: 0, bRunning: true });
    expect(controller.syncRunning).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RUNNING_LIST_DELAY);

    expect(controller.syncRunning).toHaveBeenCalled();
  });

  it("unregisters everything", () => {
    const { stop, unregister } = setup();
    stop();
    expect(unregister).toHaveBeenCalledTimes(5);
  });

  it("carries on when Steam lacks an API", () => {
    vi.stubGlobal("SteamClient", {});
    const log = vi.fn();

    watchSteam({} as HdrController, log)();

    expect(log).toHaveBeenCalledTimes(5);
  });
});

describe("saved settings", () => {
  it.each([null, "junk", [], 3])("starts fresh from %j", (raw) => {
    expect(parseSettings(raw)).toEqual({ version: 1, profiles: {}, restore: {} });
  });

  it("drops invalid entries and keeps the rest", () => {
    const parsed = parseSettings({
      profiles: { "1": { hdr: true }, "2": { hdr: "yes" }, "3": null },
      restore: { TV: true, Monitor: 1 },
    });

    expect(parsed).toMatchObject({ profiles: { "1": { hdr: true, name: "1" } }, restore: { TV: true } });
    expect(Object.keys(parsed.profiles)).toEqual(["1"]);
  });

  it("keeps the games saved by the first test build", () => {
    const parsed = parseSettings({
      version: 1,
      enabled: false,
      profiles: { "10": { hdr: true, name: "Game" } },
      defaults: { TV: false },
      overrides: {},
    });

    expect(parsed).toEqual({ version: 1, profiles: { "10": { hdr: true, name: "Game" } }, restore: {} });
  });
});
