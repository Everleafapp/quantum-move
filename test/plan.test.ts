import { test } from "node:test";
import assert from "node:assert/strict";
import { planMoves } from "../src/core/plan.js";
import type { Position } from "../src/core/types.js";

const E = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const VAULT = "0x8a59Bf08A900Cc93e2df97A2Ed43490f5aB96DaF";
const SN = "0x065c41a6e8f298670e8406d4f717a76ea08cb5c3d2c017232dc03b3e18c9c4db";
const SN_LEAF = "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde";
const SOL = "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg";

const pos = (p: Partial<Position> & Pick<Position, "family" | "status" | "chain">): Position => ({
  address: E,
  chainName: p.chain,
  reason: "r.",
  holdings: [{ symbol: "X", decimals: 18, amount: 1n }],
  ...p,
});

test("exposed before hidden before contracts; vaults and empty skipped; unread warned", () => {
  const plan = planMoves(
    [
      pos({ family: "evm", status: "hidden", chain: "base" }),
      pos({ family: "evm", status: "contract", chain: "bsc" }),
      pos({ family: "evm", status: "exposed", chain: "ethereum" }),
      pos({ family: "evm", status: "vault", chain: "arbitrum" }),
      pos({ family: "evm", status: "empty", chain: "monad", holdings: [] }),
      pos({ family: "evm", status: "unread", chain: "arc" }),
    ],
    { evm: VAULT },
    { now: 1 },
  );
  // Ethereum has no Leaf Vault factory: the vault destination is refused there (see guard.test.ts).
  assert.deepEqual(plan.steps.map((s) => [s.chain, s.priority, s.action]), [
    ["ethereum", "now", "none"],
    ["base", "soon", "sign"],
    ["bsc", "check", "manual"],
  ]);
  assert.deepEqual(plan.steps.map((s) => s.order), [1, 2, 3]);
  assert.deepEqual(plan.skipped.map((s) => s.chain), ["arbitrum", "monad"]);
  assert.ok(plan.warnings.some((w) => w.includes("arc") || w.includes("did not answer")));
  assert.equal(plan.createdAt, 1);
});

test("exposed steps are ordered by known USD value, unpriced after", () => {
  const plan = planMoves([
    pos({ family: "solana", status: "exposed", chain: "solana", address: SOL, holdings: [{ symbol: "SOL", decimals: 9, amount: 5n, valueUsd: 10 }] }),
    pos({ family: "evm", status: "exposed", chain: "ethereum", holdings: [{ symbol: "ETH", decimals: 18, amount: 5n }] }),
    pos({ family: "starknet", status: "exposed", chain: "starknet", address: SN, holdings: [{ symbol: "STRK", decimals: 18, amount: 5n, valueUsd: 900 }] }),
  ]);
  assert.deepEqual(plan.steps.map((s) => s.chain), ["starknet", "solana", "ethereum"]);
});

test("without prices: Bitcoin, EVM, Solana, Starknet, then input order", () => {
  const plan = planMoves([
    pos({ family: "starknet", status: "exposed", chain: "starknet", address: SN }),
    pos({ family: "solana", status: "exposed", chain: "solana", address: SOL }),
    pos({ family: "bitcoin", status: "exposed", chain: "bitcoin", address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" }),
    pos({ family: "evm", status: "exposed", chain: "base" }),
    pos({ family: "evm", status: "exposed", chain: "ethereum" }),
  ]);
  assert.deepEqual(plan.steps.map((s) => s.chain), ["bitcoin", "base", "ethereum", "solana", "starknet"]);
});

test("destinations: per family, missing ones are named, a destination equal to the source is refused", () => {
  const plan = planMoves(
    [
      pos({ family: "evm", status: "exposed", chain: "ethereum" }),
      pos({ family: "starknet", status: "exposed", chain: "starknet", address: SN }),
      pos({ family: "solana", status: "exposed", chain: "solana", address: SOL }),
    ],
    { evm: E, starknet: SN_LEAF },
  );
  const [evm, sol, sn] = plan.steps;
  assert.equal(evm.to, null); // same as source
  assert.equal(evm.action, "none");
  assert.equal(sn.to, "0x00123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde");
  assert.equal(sol.to, null);
  assert.ok(sol.notes.some((n) => n.includes("--to-solana")));
  assert.ok(plan.warnings.some((w) => w.includes("--to-solana")));
});

test("bad destination shapes are warned about", () => {
  const plan = planMoves([pos({ family: "evm", status: "exposed", chain: "ethereum" })], { evm: "not-an-address" });
  assert.equal(plan.steps[0].to, null);
  assert.ok(plan.warnings.some((w) => w.includes("not an 0x address")));
});

test("hidden steps explain the one-transaction rule; Starknet hidden explains deploy", () => {
  const plan = planMoves([
    pos({ family: "bitcoin", status: "hidden", chain: "bitcoin", address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" }),
    pos({ family: "starknet", status: "hidden", chain: "starknet", address: SN }),
  ], { bitcoin: ["bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"] });
  assert.match(plan.steps[0].why, /one transaction/);
  assert.match(plan.steps[1].why, /Deploying/);
});
