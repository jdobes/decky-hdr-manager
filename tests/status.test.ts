import { describe, expect, it } from "vitest";

import type { Snapshot } from "../src/controller";
import { describeGame } from "../src/status";

const profile = { hdr: true, name: "Game" };

const snapshot = (game: Partial<NonNullable<Snapshot["game"]>>, rest: Partial<Snapshot> = {}): Snapshot => ({
  inactive: null,
  hdr: false,
  game: { appId: "10", profile: undefined, paused: false, ...game },
  profiles: {},
  ...rest,
});

const unsupported: Partial<Snapshot> = { inactive: "internal", hdr: undefined };

describe("running game", () => {
  it.each([
    ["nothing saved", snapshot({}, { hdr: true }), { checked: true, label: "Default", detail: "HDR on" }],
    ["an override", snapshot({ profile }, { hdr: true }), { checked: true, label: "Override", detail: "HDR on" }],
    [
      "a paused override",
      snapshot({ profile, paused: true }),
      { checked: false, label: "Default", detail: "HDR off (override paused until next launch)" },
    ],
    [
      "an override on an unsupported screen",
      snapshot({ profile }, unsupported),
      { checked: true, label: "Override", detail: "HDR on (external HDR display only)" },
    ],
    ["nothing saved on an unsupported screen", snapshot({}, unsupported), { checked: false, label: "Default", detail: null }],
  ])("shows %s", (_, input, view) => {
    expect(describeGame(input)).toEqual(view);
  });
});
