/** Recursive Length Prefix encoding (Ethereum yellow paper, appendix B). Only what an unsigned transaction needs. */
import { bigToBytes, concat } from "./hex.js";

export type RlpItem = Uint8Array | RlpItem[];

function length(len: number, offset: number): Uint8Array {
  if (len < 56) return new Uint8Array([offset + len]);
  const l = bigToBytes(BigInt(len));
  return concat(new Uint8Array([offset + 55 + l.length]), l);
}

export function rlpEncode(item: RlpItem): Uint8Array {
  if (item instanceof Uint8Array) {
    if (item.length === 1 && item[0] < 0x80) return item;
    return concat(length(item.length, 0x80), item);
  }
  const body = concat(...item.map(rlpEncode));
  return concat(length(body.length, 0xc0), body);
}
