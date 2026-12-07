/**
 * Which chain family an address belongs to, and a refusal for anything that looks like a private key or seed.
 * Inputs never leave the machine before they pass `refuseSecrets`.
 */
import { base58 } from "@scure/base";
import type { Family } from "./types.js";

/** Starknet field prime is 2^251 + 17 * 2^192 + 1; an address is below 2^251. */
const STARK_ADDRESS_LIMIT = 1n << 251n;

export class SecretRefused extends Error {
  constructor(what: string) {
    super(`That looks like ${what}. This tool never needs a private key, seed or recovery phrase. Nothing was sent or stored. If it was real, treat it as exposed and move funds with your own wallet.`);
    this.name = "SecretRefused";
  }
}

export const isEvmAddress = (a: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(a);

/** Starknet: 0x and up to 64 hex digits (not 40, which is EVM), value below 2^251. "starknet:0x..." is also accepted. */
export function isStarknetAddress(input: string): boolean {
  const a = input.replace(/^starknet:/i, "");
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(a) || a.length === 42) return false;
  const v = BigInt(a);
  return v > 0n && v < STARK_ADDRESS_LIMIT;
}

/** The canonical 0x + 64 hex form of a Starknet address. */
export function normalizeStarknet(input: string): string {
  const a = input.trim().replace(/^starknet:/i, "");
  if (!isStarknetAddress(a)) throw new Error("not a Starknet address");
  return "0x" + BigInt(a).toString(16).padStart(64, "0");
}

export function isSolanaAddress(a: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) return false;
  try {
    return base58.decode(a).length === 32;
  } catch {
    return false;
  }
}

/** A loose Bitcoin shape check; the scanners parse it properly. */
export function looksLikeBitcoin(a: string): boolean {
  return /^(bc1|tb1|bcrt1)[02-9ac-hj-np-z]{8,87}$/i.test(a) || /^[13mn2][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a);
}

/** What kind of secret the input looks like, or null. Covers the shapes the Bitcoin tools don't. */
export function detectSecret(input: string): string | null {
  const s = input.trim();
  // 0x + 64 hex at or above 2^251 can't be a Starknet address: it is shaped like an EVM or Stark private key.
  if (/^0x[0-9a-fA-F]{64}$/.test(s) && BigInt(s) >= STARK_ADDRESS_LIMIT) return "a private key (64 hex digits)";
  if (/^[0-9a-fA-F]{64}$/.test(s)) return "a private key (64 hex digits)";
  if (/^\[\s*\d{1,3}(\s*,\s*\d{1,3}){63}\s*\]$/.test(s)) return "a Solana secret key (64-number array)";
  if (/^[1-9A-HJ-NP-Za-km-z]{85,90}$/.test(s)) {
    try {
      if (base58.decode(s).length === 64) return "a Solana secret key";
    } catch {
      /* not base58 */
    }
  }
  if (/^[xtyzuvYZUV]prv[1-9A-HJ-NP-Za-km-z]{100,112}$/.test(s)) return "an extended private key (xprv)";
  if (/^[5KLc9][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(s)) return "a private key in WIF format";
  const words = s.split(/\s+/);
  if ([12, 15, 18, 21, 24].includes(words.length) && words.every((w) => /^[a-z]{3,8}$/.test(w))) return "a recovery phrase";
  return null;
}

export function refuseSecrets(input: string): void {
  const what = detectSecret(input);
  if (what) throw new SecretRefused(what);
}

/** EVM first (exactly 40 hex), then Starknet, then Bitcoin, then Solana. */
export function detectFamily(input: string): Family | null {
  const a = input.trim();
  if (isEvmAddress(a)) return "evm";
  if (isStarknetAddress(a)) return "starknet";
  if (looksLikeBitcoin(a)) return "bitcoin";
  if (isSolanaAddress(a)) return "solana";
  return null;
}
