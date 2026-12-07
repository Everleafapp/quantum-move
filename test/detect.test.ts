import { test } from "node:test";
import assert from "node:assert/strict";
import { detectFamily, detectSecret, normalizeStarknet, refuseSecrets, SecretRefused } from "../src/core/detect.js";

test("families", () => {
  assert.equal(detectFamily("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"), "evm");
  assert.equal(detectFamily("0x065c41a6e8f298670e8406d4f717a76ea08cb5c3d2c017232dc03b3e18c9c4db"), "starknet");
  assert.equal(detectFamily("starknet:0x65c41a6e8f298670e8406d4f717a76ea08cb5c3d2c017232dc03b3e18c9c4db"), "starknet");
  assert.equal(detectFamily("vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg"), "solana");
  assert.equal(detectFamily("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"), "bitcoin");
  assert.equal(detectFamily("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"), "bitcoin");
  assert.equal(detectFamily("hello"), null);
  assert.equal(detectFamily("0x0"), null);
});

test("Starknet addresses normalise to 0x + 64 hex", () => {
  assert.equal(normalizeStarknet("0x65c41a6e8f298670e8406d4f717a76ea08cb5c3d2c017232dc03b3e18c9c4db"), "0x065c41a6e8f298670e8406d4f717a76ea08cb5c3d2c017232dc03b3e18c9c4db");
  assert.throws(() => normalizeStarknet("0x" + "f".repeat(64)));
});

test("secrets are refused without being echoed", () => {
  const evmKey = "0x" + "ab".repeat(32); // >= 2^251, so it can't be a Starknet address
  assert.match(detectSecret(evmKey) ?? "", /private key/);
  assert.match(detectSecret("ab".repeat(32)) ?? "", /private key/);
  assert.match(detectSecret("abandon ".repeat(11) + "about") ?? "", /recovery phrase/);
  assert.match(detectSecret("[" + Array(64).fill(7).join(",") + "]") ?? "", /Solana secret/);
  assert.match(detectSecret("5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ") ?? "", /WIF/);
  assert.equal(detectSecret("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"), null);
  try {
    refuseSecrets(evmKey);
    assert.fail("should refuse");
  } catch (e) {
    assert.ok(e instanceof SecretRefused);
    assert.ok(!(e as Error).message.includes("abab"));
  }
});
