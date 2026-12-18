import { describe, expect, it } from "vitest";
import { isBroadcastLike, parsePollReply } from "./artnet-probe.js";

function reply(): Buffer {
  const b = Buffer.alloc(239);
  Buffer.from("Art-Net\0", "latin1").copy(b, 0);
  b.writeUInt16LE(0x2100, 8);
  b.set([10, 1, 2, 3], 10);
  b[18] = 1; b[19] = 2; // Net 1, Sub 2
  b.write("Kurz", 26, "latin1");
  b.write("Langer Name", 44, "latin1");
  b.writeUInt16BE(2, 172);
  b[174] = 0x80; b[175] = 0x40; // port 0 output, port 1 input only
  b[190] = 0x05; b[191] = 0x07;
  return b;
}
describe("parsePollReply", () => {
  it("reads names and the output Port-Address (Net/Sub/Universe)", () => {
    expect(parsePollReply(reply())).toEqual({ ip: "10.1.2.3", shortName: "Kurz", longName: "Langer Name", outputUniverses: [(1 << 8) | (2 << 4) | 5] });
  });
  it("rejects other packets and truncated replies", () => {
    expect(parsePollReply(Buffer.from("nope"))).toBeUndefined();
    expect(parsePollReply(reply().subarray(0, 100))).toBeUndefined();
  });
});
describe("isBroadcastLike", () => {
  it.each(["255.255.255.255", "192.168.1.255", "0.0.0.0"])("blocks %s", (h) => expect(isBroadcastLike(h)).toBe(true));
  it("allows a node address", () => expect(isBroadcastLike("192.168.1.20")).toBe(false));
});
