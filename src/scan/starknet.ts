/**
 * Starknet exposure, read from a public Starknet JSON-RPC node (no key).
 *
 * A Starknet account is a contract. Its address is a hash of its class, a salt and its constructor arguments (which
 * hold the signer's public key), so before the account is deployed only that hash is visible. Deploying it puts the
 * constructor arguments, and so the public key, on-chain; standard accounts also return it from a view function.
 *
 *   deployed, answers leaves_left()  -> vault    (a leaf account: hash-based one-time signer)
 *   deployed, class in safeClassHashes -> vault
 *   deployed, shows a signer key       -> exposed  (Stark-curve ECDSA, an elliptic curve like secp256k1)
 *   deployed, has sent (nonce > 0)     -> exposed  (its key was in the deploy transaction)
 *   deployed, no key and no nonce      -> contract
 *   not deployed, holds STRK or ETH    -> hidden
 *   not deployed, holds nothing        -> empty
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { jsonRpc, type RpcOptions } from "@everleaf/quantum-kit/exposure";
import { normalizeStarknet } from "../core/detect.js";
import { ETH, STRK } from "../core/starknet.js";
import type { Holding, Position } from "../core/types.js";

export const STARKNET_RPCS: readonly string[] = ["https://starknet-rpc.publicnode.com", "https://api.zan.top/public/starknet-mainnet"];

/** starknet_keccak: keccak-256 of the name, top 6 bits cleared. */
export function selector(name: string): string {
  const h = keccak_256(new TextEncoder().encode(name));
  let v = 0n;
  for (const b of h) v = (v << 8n) | BigInt(b);
  return "0x" + (v & ((1n << 250n) - 1n)).toString(16);
}

const KEY_GETTERS = ["get_public_key", "getPublicKey", "get_owner", "get_signers", "getSigner"];

export interface StarknetScanOptions extends RpcOptions {
  rpcs?: readonly string[];
  /** Class hashes of accounts with hash-based signers (counted as safe). */
  safeClassHashes?: readonly string[];
}

async function call(urls: readonly string[], to: string, fn: string, calldata: string[], o: RpcOptions): Promise<string[] | null> {
  try {
    return await jsonRpc<string[]>(urls, "starknet_call", [{ contract_address: to, entry_point_selector: selector(fn), calldata }, "latest"], o);
  } catch {
    return null;
  }
}

/** null = not deployed. Throws when no node answers. */
async function classHash(urls: readonly string[], address: string, o: RpcOptions): Promise<string | null> {
  try {
    return await jsonRpc<string>(urls, "starknet_getClassHashAt", ["latest", address], o);
  } catch (e) {
    if (/not found/i.test(String((e as Error)?.message))) return null;
    throw e;
  }
}

const u256 = (r: string[] | null): bigint | null => (r && r.length >= 2 ? BigInt(r[0]) + (BigInt(r[1]) << 128n) : r && r.length === 1 ? BigInt(r[0]) : null);

export async function starknetBalances(address: string, o: StarknetScanOptions = {}): Promise<Holding[]> {
  const urls = o.rpcs ?? STARKNET_RPCS;
  const [strk, eth] = await Promise.all([STRK, ETH].map(async (t) => u256(await call(urls, t, "balanceOf", [address], o))));
  if (strk == null && eth == null) throw new Error("Starknet balances could not be read");
  return [
    { symbol: "STRK", decimals: 18, amount: strk ?? 0n, token: STRK },
    { symbol: "ETH", decimals: 18, amount: eth ?? 0n, token: ETH },
  ];
}

export async function scanStarknet(input: string, o: StarknetScanOptions = {}): Promise<Position> {
  const address = normalizeStarknet(input);
  const urls = o.rpcs ?? STARKNET_RPCS;
  const base = { family: "starknet" as const, address, chain: "starknet", chainName: "Starknet" };
  let cls: string | null;
  let holdings: Holding[];
  try {
    [cls, holdings] = await Promise.all([classHash(urls, address, o), starknetBalances(address, o)]);
  } catch (e) {
    return { ...base, status: "unread", reason: "Starknet did not answer.", holdings: [] };
  }
  const held = holdings.some((h) => h.amount > 0n);
  if (cls == null) {
    return held
      ? { ...base, addressType: "undeployed", status: "hidden", holdings, reason: "This account is not deployed yet, so only a hash of its key is visible." }
      : { ...base, addressType: "undeployed", status: "empty", holdings, reason: "Not deployed and holds nothing." };
  }
  const nonce = await jsonRpc<string>(urls, "starknet_getNonce", ["latest", address], o).then((n) => Number(BigInt(n)), () => 0);
  const safe = (o.safeClassHashes ?? []).some((h) => BigInt(h) === BigInt(cls!));
  if (safe || (await call(urls, address, "leaves_left", [], o)) != null) {
    return { ...base, addressType: "leaf-account", nonce, status: "vault", holdings, reason: "A leaf account: it signs with one-time hash-based keys." };
  }
  let keyShown = false;
  for (const fn of KEY_GETTERS) {
    const r = await call(urls, address, fn, [], o);
    if (r && r.some((x) => BigInt(x) !== 0n)) {
      keyShown = true;
      break;
    }
  }
  if (keyShown || nonce > 0) {
    return {
      ...base,
      addressType: "account",
      nonce,
      status: "exposed",
      holdings,
      reason: keyShown
        ? "A deployed account: its Stark-curve public key can be read on-chain."
        : "A deployed account that has sent transactions: its public key was in its deploy transaction.",
    };
  }
  return { ...base, addressType: "contract", nonce, status: "contract", holdings, reason: "A contract with no readable signer key." };
}
