import { isArtPollReply } from "./plugin-artnet.js";

export interface NodeInfo {
  ip: string;
  shortName: string;
  longName: string;
  /** Port-Addresses (15 bit) the node outputs DMX on, read from ArtPollReply per Art-Net spec. */
  outputUniverses: number[];
}

const text = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString("latin1").split("\0")[0] ?? "";

/** Parses an ArtPollReply. Returns undefined if it is not one or too short. */
export function parsePollReply(msg: Buffer): NodeInfo | undefined {
  if (!isArtPollReply(msg) || msg.length < 194) return undefined;
  const net = msg[18]! & 0x7f;
  const sub = msg[19]! & 0x0f;
  const numPorts = Math.min(msg.readUInt16BE(172), 4);
  const outputUniverses: number[] = [];
  for (let i = 0; i < numPorts; i++) {
    const isOutput = (msg[174 + i]! & 0x80) !== 0;
    if (isOutput) outputUniverses.push((net << 8) | (sub << 4) | (msg[190 + i]! & 0x0f));
  }
  return { ip: [...msg.subarray(10, 14)].join("."), shortName: text(msg, 26, 44), longName: text(msg, 44, 108), outputUniverses };
}

/** Broadcast targets must never receive test DMX: only a single named node. */
export function isBroadcastLike(host: string): boolean {
  return host === "255.255.255.255" || /\.255$/.test(host) || host === "0.0.0.0";
}
