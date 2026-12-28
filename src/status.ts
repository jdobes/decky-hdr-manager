/** What the panel shows for the running game. */
import type { Snapshot } from "./controller";

export interface GameView {
  /** Position of the HDR switch. */
  checked: boolean;
  /** Whether the text is about Steam's own setting or this game's override. */
  label: "Default" | "Override";
  detail: string | null;
}

const hdr = (on: boolean) => (on ? "HDR on" : "HDR off");

export function describeGame(s: Snapshot): GameView {
  const { profile, paused } = s.game!;

  if (s.inactive !== null) {
    return profile
      ? { checked: profile.hdr, label: "Override", detail: `${hdr(profile.hdr)} (external HDR display only)` }
      : { checked: false, label: "Default", detail: null };
  }
  const current = s.hdr!;
  if (paused) return { checked: current, label: "Default", detail: `${hdr(current)} (override paused until next launch)` };
  if (profile) return { checked: profile.hdr, label: "Override", detail: hdr(profile.hdr) };
  return { checked: current, label: "Default", detail: hdr(current) };
}
