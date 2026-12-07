/** Starknet positions come from quantum-kit's scanner (one set of rules); this checks the mapping to positions. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { starknetSelector } from "@everleaf/quantum-kit/exposure";
import { scanStarknet, starknetBalances } from "../src/scan/starknet.js";
import { ETH, STRK } from "../src/core/starknet.js";

interface Account {
  cls?: string;
  nonce?: number;
  views?: Record<string, string[]>;
  strk?: bigint;
  eth?: bigint;
}

function fakeNode(accounts: Record<string, Account>) {
  const names = ["signer_info", "get_public_key", "getPublicKey", "get_owner", "get_signers", "get_owner_guid", "balance_of"];
  const bySel = Object.fromEntries(names.map((n) => [BigInt(starknetSelector(n)).toString(), n]));
  const find = (a: string) => accounts[BigInt(a).toString(16)];
  return (async (_url: string, init?: { body?: string }) => {
    const { method, params } = JSON.parse(init!.body!);
    const ok = (result: unknown) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    const err = (code: number, message: string) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, error: { code, message } }) });
    if (method === "starknet_getClassHashAt") {
      const a = find(params[1]);
      return a?.cls ? ok(a.cls) : err(20, "Contract not found");
    }
    if (method === "starknet_getNonce") return ok("0x" + (find(params[1])?.nonce ?? 0).toString(16));
    if (method === "starknet_call") {
      const { contract_address, entry_point_selector, calldata } = params[0];
      const fn = bySel[BigInt(entry_point_selector).toString()];
      if (fn === "balance_of") {
        const a = find(calldata[0]);
        const v = BigInt(contract_address) === BigInt(STRK) ? a?.strk ?? 0n : BigInt(contract_address) === BigInt(ETH) ? a?.eth ?? 0n : 0n;
        return ok(["0x" + v.toString(16), "0x0"]);
      }
      const v = find(contract_address)?.views?.[fn];
      return v ? ok(v) : err(40, "Requested entry point does not exist in the contract");
    }
    return err(-32601, "no");
  }) as never;
}

const node = fakeNode({
  aaa: { cls: "0x1", nonce: 3, views: { get_public_key: ["0x47bf"] }, strk: 5n * 10n ** 18n, eth: 7n },
  bbb: { strk: 10n },
  ccc: { cls: "0x2", views: { signer_info: ["0x99", "0x0", "0xa", "0x1", "0x3", "0x0"] }, strk: 1n },
  ddd: { cls: "0x3" },
  eee: {},
  fff: { cls: "0x4", nonce: 2, views: { get_owner: ["0x" + "12".repeat(20)] } },
  abc: { cls: "0x99", strk: 1n },
});
const o = { fetch: node, rpcs: ["https://fake.node"] };

test("deployed account showing its key is exposed, with STRK and ETH holdings and token addresses", async () => {
  const p = await scanStarknet("0xaaa", o);
  assert.equal(p.status, "exposed");
  assert.equal(p.address, "0x" + "aaa".padStart(64, "0"));
  assert.equal(p.addressType, "account");
  assert.deepEqual(p.holdings.map((h) => [h.symbol, h.amount, h.token]), [["STRK", 5n * 10n ** 18n, STRK], ["ETH", 7n, ETH]]);
  assert.equal(p.nonce, 3);
});

test("undeployed with funds is hidden, without funds empty", async () => {
  const b = await scanStarknet("0xbbb", o);
  assert.equal(b.status, "hidden");
  assert.equal(b.addressType, "undeployed");
  assert.equal((await scanStarknet("0xeee", o)).status, "empty");
});

test("a leaf account (answers signer_info) or a listed class is a vault", async () => {
  assert.equal((await scanStarknet("0xccc", o)).status, "vault");
  assert.equal((await scanStarknet("0xabc", { ...o, safeClassHashes: ["0x99"] })).status, "vault");
});

test("a contract without a readable signer is a contract; an Ethereum-address owner that sent is exposed", async () => {
  assert.equal((await scanStarknet("0xddd", o)).status, "contract");
  assert.equal((await scanStarknet("0xfff", o)).status, "exposed");
});

test("no node answers: unread", async () => {
  const down = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as never;
  assert.equal((await scanStarknet("0xaaa", { fetch: down, rpcs: ["https://down"] })).status, "unread");
  await assert.rejects(starknetBalances("0xaaa", { fetch: down, rpcs: ["https://down"] }));
});
