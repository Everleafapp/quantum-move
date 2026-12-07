import { test } from "node:test";
import assert from "node:assert/strict";
import { rlpEncode } from "../src/core/rlp.js";
import { bigToBytes, bytesToHex, formatUnits } from "../src/core/hex.js";
import { buildEvmTransfer } from "../src/core/evm.js";
import { buildSolanaTransfer, SYSTEM_PROGRAM } from "../src/core/solana.js";
import { buildStarknetMove, ETH, STRK, transferCall } from "../src/core/starknet.js";
import { base64 } from "@scure/base";

const enc = (s: string) => new TextEncoder().encode(s);

test("RLP: the reference examples", () => {
  assert.equal(bytesToHex(rlpEncode(enc("dog"))), "83646f67");
  assert.equal(bytesToHex(rlpEncode([enc("cat"), enc("dog")])), "c88363617483646f67");
  assert.equal(bytesToHex(rlpEncode(new Uint8Array(0))), "80");
  assert.equal(bytesToHex(rlpEncode([])), "c0");
  assert.equal(bytesToHex(rlpEncode(bigToBytes(0n))), "80");
  assert.equal(bytesToHex(rlpEncode(bigToBytes(15n))), "0f");
  assert.equal(bytesToHex(rlpEncode(bigToBytes(1024n))), "820400");
  assert.equal(bytesToHex(rlpEncode([[], [[]], [[], [[]]]])), "c7c0c1c0c3c0c1c0");
  const lorem = "Lorem ipsum dolor sit amet, consectetur adipisicing elit";
  assert.equal(bytesToHex(rlpEncode(enc(lorem))), "b838" + bytesToHex(enc(lorem)));
});

test("EVM: unsigned EIP-1559 transfer (cross-checked against an independent parser)", () => {
  const r = buildEvmTransfer({
    chainId: 1,
    from: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
    to: "0x8a59Bf08A900Cc93e2df97A2Ed43490f5aB96DaF",
    balance: 5_836_636_564_042_253_784n,
    nonce: 0x175b,
    maxFeePerGas: 0x14ebca46n,
    maxPriorityFeePerGas: 0x1c4cn,
  });
  assert.equal(r.kind, "evm-eip1559");
  if (r.kind !== "evm-eip1559") return;
  assert.equal(r.maxFee, 21_000n * 0x14ebca46n);
  assert.equal(r.value, 5_836_636_564_042_253_784n - r.maxFee);
  assert.equal(r.unsignedSerialized, "0x02ef0182175b821c4c8414ebca46825208948a59bf08a900cc93e2df97a2ed43490f5ab96daf8850ffdf53cca2c7a880c0");
  assert.equal(r.request.gas, "0x5208");
  assert.equal(r.request.type, "0x2");
});

test("EVM: refuses dust, same address and bad fees", () => {
  const base = { chainId: 1, from: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", to: "0x8a59Bf08A900Cc93e2df97A2Ed43490f5aB96DaF", nonce: 0, maxFeePerGas: 10n, maxPriorityFeePerGas: 1n };
  assert.equal(buildEvmTransfer({ ...base, balance: 210_000n }).kind, "too-small");
  assert.throws(() => buildEvmTransfer({ ...base, balance: 10n ** 18n, to: base.from }), /same/);
  assert.throws(() => buildEvmTransfer({ ...base, balance: 10n ** 18n, maxPriorityFeePerGas: 11n }), /priority/);
});

test("Solana: unsigned legacy transfer layout", () => {
  const r = buildSolanaTransfer({ from: "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg", to: "11111111111111111111111111111112", lamports: 39_869_364n, recentBlockhash: "FE7ze5KzEzkD1LC3bF6tqHjf59CK8WWpVr3pMfXSj8ow" });
  assert.equal(r.kind, "solana-legacy");
  if (r.kind !== "solana-legacy") return;
  assert.equal(r.lamports, 39_864_364n);
  const tx = base64.decode(r.transaction);
  const msg = base64.decode(r.message);
  assert.equal(tx[0], 1); // one signature slot
  assert.ok(tx.subarray(1, 65).every((b) => b === 0)); // empty
  assert.deepEqual(tx.subarray(65), msg);
  assert.deepEqual([...msg.subarray(0, 4)], [1, 0, 1, 3]);
  assert.equal(msg.length, 3 + 1 + 96 + 32 + 1 + 1 + 1 + 2 + 1 + 12);
  const data = msg.subarray(msg.length - 12);
  assert.deepEqual([...data.subarray(0, 4)], [2, 0, 0, 0]);
  assert.equal(new DataView(data.buffer, data.byteOffset + 4, 8).getBigUint64(0, true), 39_864_364n);
  assert.equal(SYSTEM_PROGRAM, "11111111111111111111111111111111");
});

test("Solana: fee and rent rules", () => {
  const b = { from: "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg", to: "11111111111111111111111111111112", recentBlockhash: "FE7ze5KzEzkD1LC3bF6tqHjf59CK8WWpVr3pMfXSj8ow" };
  assert.equal(buildSolanaTransfer({ ...b, lamports: 5000n }).kind, "too-small");
  assert.equal(buildSolanaTransfer({ ...b, lamports: 100_000n, destinationIsNew: true }).kind, "too-small");
  assert.equal(buildSolanaTransfer({ ...b, lamports: 100_000n }).kind, "solana-legacy");
});

test("Starknet: u256 calldata and the STRK fee reserve", () => {
  const to = "0x0123";
  assert.deepEqual(transferCall(STRK, to, (1n << 128n) + 5n).calldata, [to, "0x5", "0x1"]);
  const r = buildStarknetMove({ from: "0x65c4", to, holdings: [{ token: STRK, symbol: "STRK", amount: 3n * 10n ** 18n }, { token: ETH, symbol: "ETH", amount: 7n }] });
  assert.equal(r.kind, "starknet-calls");
  if (r.kind !== "starknet-calls") return;
  assert.deepEqual(r.moved.map((m) => m.amount), [2n * 10n ** 18n, 7n]);
  assert.equal(buildStarknetMove({ from: "0x1", to, holdings: [{ token: STRK, symbol: "STRK", amount: 10n ** 17n }] }).kind, "too-small");
  assert.throws(() => buildStarknetMove({ from: "0x123", to: "0x0123", holdings: [] }), /same/);
});

test("formatUnits", () => {
  assert.equal(formatUnits(1_500_000_000_000_000_000n, 18), "1.5");
  assert.equal(formatUnits(0n, 8), "0");
  assert.equal(formatUnits(1n, 9), "0.000000001");
});
