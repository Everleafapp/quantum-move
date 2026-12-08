import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { base58, base64 } from "@scure/base";
import {
  associatedTokenAddress,
  buildSolanaTokenMoves,
  compileLegacyMessage,
  isOnCurve,
  tokenMovesCost,
  TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  CLASSIC_TX_LIMIT,
} from "../src/core/solana-token.js";
import { planMoves } from "../src/core/plan.js";
import { tokenHolding } from "../src/scan/evm-solana.js";
import type { Position } from "../src/core/types.js";

// Reference values computed with @solana/web3.js 1.98.4 (PublicKey.findProgramAddressSync / isOnCurve).
const ATA_VECTORS = [
  ["11111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", TOKEN_PROGRAM, "G9xKTRhM57AL4my3ZRVNqM95mxtACgKdNRPX6EVhB7hv"],
  ["So11111111111111111111111111111111111111112", "So11111111111111111111111111111111111111112", TOKEN_PROGRAM, "5o9nTwSiofKC5DnLiv2gsjPYmGNgh2hAjieyAzyUuwi2"],
  ["Vote111111111111111111111111111111111111111", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", TOKEN_2022_PROGRAM, "2b39xoi46thwRDkfXPUjQ7yuFVb37dTgKukhtS6ibVut"],
];
// isOnCurve(sha256("v" + i)) for i = 0..63, from the same library.
const ON_CURVE = "1100111100010010110010101011000011001110100111011000110000100000";

test("associated token addresses match the reference", () => {
  for (const [wallet, mint, program, want] of ATA_VECTORS) assert.equal(associatedTokenAddress(wallet, mint, program), want);
});

test("on-curve check matches the reference on 64 hashes", () => {
  const got = Array.from({ length: 64 }, (_, i) => (isOnCurve(createHash("sha256").update(`v${i}`).digest()) ? "1" : "0")).join("");
  assert.equal(got, ON_CURVE);
  assert.equal(isOnCurve(new Uint8Array(31)), false);
});

const OWNER = base58.encode(new Uint8Array(32).fill(7));
const TO = base58.encode(new Uint8Array(32).fill(8));
const BH = base58.encode(new Uint8Array(32).fill(9));
const k = (n: number) => base58.encode(Uint8Array.from({ length: 32 }, (_, i) => (i * 31 + n) & 0xff));

test("legacy message: fee payer first, signers, then writable, then read-only", () => {
  const msg = compileLegacyMessage(
    OWNER,
    [{ programId: TOKEN_PROGRAM, keys: [{ pubkey: k(1), isSigner: false, isWritable: false }, { pubkey: k(2), isSigner: false, isWritable: true }, { pubkey: OWNER, isSigner: true, isWritable: false }], data: Uint8Array.of(9) }],
    BH,
  );
  assert.deepEqual([...msg.subarray(0, 4)], [1, 0, 2, 4]); // 1 signer, 0 read-only signed, 2 read-only unsigned, 4 keys
  assert.equal(base58.encode(msg.subarray(4, 36)), OWNER);
  assert.equal(base58.encode(msg.subarray(36, 68)), k(2)); // writable
  assert.equal(base58.encode(msg.subarray(68, 100)), k(1));
  assert.equal(base58.encode(msg.subarray(100, 132)), TOKEN_PROGRAM);
});

test("token moves: create + transfer + close per token, packed under 1,232 bytes, in order", () => {
  const moves = Array.from({ length: 12 }, (_, i) => ({ tokenProgram: i % 2 ? TOKEN_2022_PROGRAM : TOKEN_PROGRAM, account: k(100 + i), mint: k(200 + i), amount: BigInt(1000 + i), decimals: 6, close: true }));
  const txs = buildSolanaTokenMoves({ owner: OWNER, to: TO, recentBlockhash: BH, moves });
  assert.ok(txs.length >= 2);
  for (const t of txs) {
    assert.ok(t.bytes <= CLASSIC_TX_LIMIT, `${t.bytes}`);
    const wire = base64.decode(t.transaction);
    assert.equal(wire.length, t.bytes);
    assert.deepEqual([...wire.subarray(0, 65)], [1, ...new Array(64).fill(0)]); // one empty signature slot
    assert.deepEqual(base64.decode(t.message), wire.subarray(65));
  }
  const order = txs.flatMap((t) => [...t.purpose.matchAll(/base units of (\w+)/g)].map((m) => m[1]));
  assert.deepEqual(order, moves.map((m) => m.mint));
  // TransferChecked data: 12, amount u64 LE, decimals
  const wire = base64.decode(txs[0].transaction);
  const needle = Uint8Array.of(12, 0xe8, 0x03, 0, 0, 0, 0, 0, 0, 6);
  assert.ok(Buffer.from(wire).includes(Buffer.from(needle)));
  assert.equal(tokenMovesCost(txs.length, [2_039_280n, 2_074_080n]), 5000n * BigInt(txs.length) + 4_113_360n);
});

test("wrapped SOL is closed, not transferred; refuses moving to itself", () => {
  const [t] = buildSolanaTokenMoves({ owner: OWNER, to: TO, recentBlockhash: BH, moves: [{ tokenProgram: TOKEN_PROGRAM, account: k(1), mint: "So11111111111111111111111111111111111111112", amount: 5n, decimals: 9, close: true, native: true }] });
  assert.match(t.purpose, /unwrap/);
  const wire = base64.decode(t.transaction);
  assert.equal(wire[wire.length - 1], 9); // CloseAccount is the only instruction
  assert.throws(() => buildSolanaTokenMoves({ owner: OWNER, to: OWNER, recentBlockhash: BH, moves: [] }));
});

const holding = (over: Partial<Parameters<typeof tokenHolding>[1]> = {}) =>
  tokenHolding(OWNER, {
    program: "token-2022",
    account: k(50),
    mint: k(60),
    amount: 10n,
    decimals: 2,
    state: "initialized",
    extensions: [],
    withheldFees: 0n,
    nativeReserve: null,
    closeAuthority: null,
    mintAccountSize: 170,
    transferFee: 0n,
    warnings: [],
    movable: true,
    ...over,
  });

test("scan rows become holdings with close and frozen-default facts", () => {
  assert.equal(holding().solanaToken!.closable, true);
  assert.equal(holding({ withheldFees: 1n }).solanaToken!.closable, false);
  assert.equal(holding({ closeAuthority: k(3) }).solanaToken!.closable, false);
  assert.equal(holding({ closeAuthority: OWNER }).solanaToken!.closable, true);
  assert.equal(holding({ extensions: ["ConfidentialTransferAccount"] }).solanaToken!.closable, false);
  assert.equal(holding({ nativeReserve: 2_039_280n }).symbol, "wSOL");
  assert.equal(holding({ warnings: [{ code: "NEW_ACCOUNTS_FROZEN", level: "warn", message: "x" }] }).solanaToken!.newAccountsFrozen, true);
});

test("the plan lists blocked and costly tokens, and a token-only address still gets a step", () => {
  const p: Position = {
    family: "solana",
    address: OWNER,
    chain: "solana",
    chainName: "Solana",
    status: "exposed",
    reason: "A Solana address is its public key.",
    holdings: [
      { symbol: "SOL", decimals: 9, amount: 0n },
      holding({ warnings: [{ code: "TRANSFER_FEE", level: "warn", message: "costs 1" }] }),
      holding({ account: k(51), movable: false, warnings: [{ code: "NON_TRANSFERABLE", level: "block", message: "soulbound" }] }),
    ],
  };
  const plan = planMoves([p], { solana: TO, kinds: { solana: "address" } });
  assert.equal(plan.steps.length, 1);
  const notes = plan.steps[0].notes.join("\n");
  assert.match(notes, /Token accounts first \(1 of 2 can be moved\)/);
  assert.match(notes, /Note: .*costs 1/);
  assert.match(notes, /Not moved: .*soulbound/);
});
