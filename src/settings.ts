/** What the plugin persists. Stored as JSON by the Python backend. */
export interface Settings {
  version: 1;
  /** Per-game HDR choice, keyed by app ID. Only the plugin's panel changes these. */
  profiles: Record<string, Profile>;
  /**
   * The HDR value to put back, keyed by display. An entry exists only while a
   * profile has changed HDR, so the value currently set there is its opposite.
   */
  restore: Record<string, boolean>;
}

export interface Profile {
  hdr: boolean;
  name: string;
}

export const emptySettings = (): Settings => ({ version: 1, profiles: {}, restore: {} });

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Accepts whatever was on disk and keeps only the parts that are valid. */
export function parseSettings(raw: unknown): Settings {
  const settings = emptySettings();
  if (!isObject(raw)) return settings;
  if (isObject(raw.profiles)) {
    for (const [appId, p] of Object.entries(raw.profiles)) {
      if (isObject(p) && typeof p.hdr === "boolean") {
        settings.profiles[appId] = { hdr: p.hdr, name: typeof p.name === "string" ? p.name : appId };
      }
    }
  }
  if (isObject(raw.restore)) {
    for (const [display, value] of Object.entries(raw.restore)) {
      if (typeof value === "boolean") settings.restore[display] = value;
    }
  }
  return settings;
}
