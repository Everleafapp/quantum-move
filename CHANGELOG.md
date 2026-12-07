# Changelog

## 0.1.0 (2026-12-07)

First release. Beta, not audited. Nothing is signed or broadcast.

- `scan`: exposure of EVM (every chain in quantum-kit), Solana, Bitcoin and Starknet addresses.
- Starknet scanner: undeployed accounts are hidden, deployed accounts with a readable key or sends are exposed,
  leaf accounts (hash-based signer) are safe.
- `plan`: an ordered plan (exposed by value, then hidden, then contracts) to Leaf Vaults, Starknet leaf accounts and
  fresh Bitcoin addresses.
- Unsigned payloads: EIP-1559 requests and raw bytes, Solana transactions, Starknet multicalls, Bitcoin PSBTs
  (through bitcoin-quantum-tools).
- Browser-safe `./core` entry, used by everleaf-app.xyz/move.
- Dead man's switch design document.
