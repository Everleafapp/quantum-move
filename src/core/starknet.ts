/**
 * Starknet move calls. A Starknet account is a contract; moving funds is one multicall that the user's wallet signs
 * (`account.execute(calls)` in starknet.js, or the wallet's own "send"). STRK and ETH are ERC-20 contracts there.
 *
 * Fees on current (v3) transactions are paid in STRK, so a little STRK stays behind for the fee by default.
 */
export const STRK = "0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
export const ETH = "0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7";
/** Left behind to pay the fee: 1 STRK. Starknet fees are usually far below this; the wallet shows the real fee. */
export const DEFAULT_STRK_RESERVE = 10n ** 18n;

const U128 = (1n << 128n) - 1n;

export interface StarknetCall {
  contractAddress: string;
  entrypoint: "transfer";
  /** [recipient, amount.low, amount.high] as hex felts. */
  calldata: [string, string, string];
}

export interface StarknetUnsignedMove {
  kind: "starknet-calls";
  calls: StarknetCall[];
  moved: { token: string; symbol: string; amount: bigint }[];
  reserve: bigint;
}

const felt = (v: bigint) => "0x" + v.toString(16);

export function transferCall(token: string, to: string, amount: bigint): StarknetCall {
  if (amount <= 0n || amount >> 256n) throw new Error("amount out of range");
  return { contractAddress: token, entrypoint: "transfer", calldata: [to, felt(amount & U128), felt(amount >> 128n)] };
}

export function buildStarknetMove(
  i: { from: string; to: string; holdings: { token?: string; symbol: string; amount: bigint }[]; strkReserve?: bigint },
): StarknetUnsignedMove | { kind: "too-small"; reason: string } {
  if (BigInt(i.from) === BigInt(i.to)) throw new Error("destination is the same as the source");
  const reserve = i.strkReserve ?? DEFAULT_STRK_RESERVE;
  const calls: StarknetCall[] = [];
  const moved: StarknetUnsignedMove["moved"] = [];
  for (const h of i.holdings) {
    if (!h.token || h.amount <= 0n) continue;
    const isStrk = BigInt(h.token) === BigInt(STRK);
    const amount = isStrk ? h.amount - reserve : h.amount;
    if (amount <= 0n) continue;
    calls.push(transferCall(h.token, i.to, amount));
    moved.push({ token: h.token, symbol: h.symbol, amount });
  }
  if (!calls.length) return { kind: "too-small", reason: "Nothing above the STRK fee reserve to move." };
  return { kind: "starknet-calls", calls, moved, reserve };
}
