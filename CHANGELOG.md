# Changelog

## 0.3.0 (2026-12-08)

- Solana: SPL Token and Token-2022 balances are planned and built, not only named. Scans use quantum-kit 0.3.0's
  token accounts. The build step makes a `solana-legacy-batch` payload: token transactions first (create the
  destination's associated token account when missing, `TransferChecked`, close the emptied source account), packed
  under 1,232 bytes each, then the SOL move with the fees and new-account rent taken off.
- Not moved, with a note: frozen accounts, paused mints, non-transferable tokens, transfer-hook mints, and mints whose
  new accounts start frozen when the destination has no account yet (or has a frozen one). Transfer fees and
  permanent delegates are listed as notes. Wrapped SOL is unwrapped to the destination.
- `core` exports the token builder (`buildSolanaTokenMoves`, `associatedTokenAddress`, ...), browser-safe.
- Tests: associated-address and curve-check vectors, message layout, packing, notes; and an end-to-end run on a
  local validator with both token programs (`scripts/e2e-solana-tokens-local.sh`, log in `runs/`).
- quantum-kit pinned to 0.3.0 (`6d89b8b`).

## 0.2.0 (2026-12-07)

**Safety fix.** 0.1.0 accepted any address as the "safe place", including a Leaf Vault address on a chain where no
vault can exist: Ethereum mainnet (no vault factory) and every Solana cluster (the vault program is not deployed).
Coins sent there could never be moved again. 0.2.0 refuses those destinations.

- Destination guard in the planner (no network, browser-safe): `NO_VAULT_FACTORY`, `NO_VAULT_PROGRAM`,
  `UNKNOWN_CHAIN`, `BAD_ADDRESS`; refused steps have no destination and are listed in `plan.refused`. Codes and
  messages match quantum-kit's guard, checked by a test.
- Live guard before building (`checkPlanDestinations`, quantum-kit's `checkDestination`): factory code, another
  contract (`NOT_A_LEAF_VAULT`), a destination that has sent (`DESTINATION_HAS_SENT`), a Starknet account that is not
  a leaf account, and a chain that does not answer (`CHAIN_UNREAD`) are refused. The CLI always runs it.
- `--dest-kind f=address`: an ordinary wallet of your own as the destination, allowed with a warning.
- `--vault-root` / `--vault-salt`: prove an undeployed vault address.
- Safe multisigs: `--safe 0x...` (library: `safes`) gives a Safe's steps a Safe Transaction Builder batch file.
- Starknet: the duplicate scanner is gone; positions come from quantum-kit's scanner. Changes that follow from it: a
  leaf account is recognised by `signer_info` (as the leaf account contract answers), and a deployed contract with
  sends but no readable signer is now "contract" instead of "exposed".
- quantum-kit pinned at 0.2.0 (`54d7d88`).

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
