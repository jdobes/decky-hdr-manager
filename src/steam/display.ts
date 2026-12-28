/**
 * The display in use, from `SteamClient.System.DisplayManager`. It replies with a
 * serialized `CMsgSystemDisplayManagerState`; the few fields needed are decoded here
 * instead of digging Steam's own decoder out of its minified code.
 */
import type { DisplayInfo } from "../controller";

type Field = number | Uint8Array;

/** Minimal protobuf reader: field number → values. Varints become numbers, length-delimited stay bytes. */
export function decodeFields(bytes: Uint8Array): Map<number, Field[]> {
  const fields = new Map<number, Field[]>();
  let at = 0;
  const varint = () => {
    let value = 0;
    let scale = 1;
    let byte: number;
    do {
      if (at >= bytes.length) throw new Error("truncated message");
      byte = bytes[at++];
      value += (byte & 0x7f) * scale;
      scale *= 128;
    } while (byte & 0x80);
    return value;
  };
  const take = (length: number) => {
    if (at + length > bytes.length) throw new Error("truncated message");
    return bytes.subarray(at, (at += length));
  };
  while (at < bytes.length) {
    const tag = varint();
    const wireType = tag % 8;
    let value: Field;
    if (wireType === 0) value = varint();
    else if (wireType === 1) value = take(8);
    else if (wireType === 2) value = take(varint());
    else if (wireType === 5) value = take(4);
    else throw new Error(`unsupported wire type ${wireType}`);
    const number = Math.floor(tag / 8);
    fields.set(number, [...(fields.get(number) ?? []), value]);
  }
  return fields;
}

function toBytes(reply: unknown): Uint8Array {
  if (typeof reply === "string") return Uint8Array.from(atob(reply), (c) => c.charCodeAt(0));
  if (ArrayBuffer.isView(reply)) return new Uint8Array(reply.buffer, reply.byteOffset, reply.byteLength);
  return new Uint8Array(reply as ArrayBuffer);
}

/** The primary display (else the first enabled one), as Steam's own pages choose it. */
export function parseDisplayState(bytes: Uint8Array): DisplayInfo | null {
  const displays = (decodeFields(bytes).get(1) ?? []).map((d) => {
    const fields = decodeFields(d as Uint8Array);
    const last = (n: number) => fields.get(n)?.slice(-1)[0];
    const text = (n: number) => {
      const value = last(n);
      return value instanceof Uint8Array ? new TextDecoder().decode(value) : "";
    };
    return {
      name: text(2),
      description: text(3),
      primary: last(4) === 1,
      enabled: last(5) === 1,
      internal: last(6) === 1,
      hdrCapable: last(16) === 1,
    };
  });
  const display = displays.find((d) => d.primary) ?? displays.find((d) => d.enabled);
  if (!display) return null;
  const name = display.description || display.name || "Unknown display";
  return { key: name, name, internal: display.internal, hdrCapable: display.hdrCapable };
}

export async function readDisplay(): Promise<DisplayInfo | null> {
  const manager = (globalThis as any).SteamClient?.System?.DisplayManager;
  if (!manager?.GetState) return null;
  const response = await manager.GetState();
  if (response?.result !== 1 || response.reply == null) return null;
  return parseDisplayState(toBytes(response.reply));
}
