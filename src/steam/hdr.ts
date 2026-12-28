/** Steam's `gamescope_hdr_enabled` client setting, the one behind the Quick Access HDR toggle. */

/** Serialized `CMsgClientSettings { gamescope_hdr_enabled }` (field 21015, a bool). */
export const HDR_ON = "uKEKAQ==";
export const HDR_OFF = "uKEKAA==";

export function readHdr(): boolean | undefined {
  const value = (globalThis as any).settingsStore?.m_ClientSettings?.gamescope_hdr_enabled;
  return typeof value === "boolean" ? value : undefined;
}

export function writeHdr(on: boolean): Promise<boolean> {
  return (globalThis as any).SteamClient.Settings.SetSetting(on ? HDR_ON : HDR_OFF);
}
