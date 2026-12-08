# quantum-move

Find which of your keys are already exposed on-chain, and get an ordered plan to move what they hold to a safe
place, as **unsigned** transactions and PSBTs for your own wallet.

- **Chains:** every EVM chain in quantum-kit (Ethereum, Base, BNB Chain, Arbitrum, ...), Solana, Bitcoin and
  **Starknet**.
- **Exposure:** a public key is "exposed" once it can be read on-chain: an EVM account that has sent, any Solana
  address, Taproot and spent Bitcoin addresses, a deployed Starknet account.
- **Plan:** exposed keys first (largest known value first), then hidden keys that hold something (move them in one
  transaction, because the first send reveals the key), then contracts to check by hand.
- **Safe places:** a Leaf Vault on an EVM chain where its factory is deployed, a Starknet leaf account, fresh
  never-used Bitcoin addresses (BIP-360 addresses once that soft fork is active; it is not today). The Solana Leaf
  Vault is not deployed on any cluster yet (2026-12-07), so a Solana vault destination is refused.
- **Destination guard:** every destination is checked before a transaction is built. See
  [Destination guard](#destination-guard).
- **Output:** EIP-1559 wallet requests and raw unsigned bytes, Solana unsigned transactions, Starknet multicalls,
  Bitcoin BIP-174 PSBTs. **Nothing is signed or broadcast.**

> **Beta, not audited.** Check every transaction in your own wallet before you sign it: the destination, the amount
> and the fee. This tool can't see your wallet and can't know which addresses are really yours.

It never asks for a private key, seed or recovery phrase. If you paste one anyway it is refused before any network
call and never echoed back.

Made by [Everleaf](https://everleaf-app.xyz). Node 20.19+. The website version is at
[everleaf-app.xyz/move](https://everleaf-app.xyz/move).

## Built on

- [Everleafapp/quantum-kit](https://github.com/Everleafapp/quantum-kit): the EVM, Solana and Starknet exposure
  scanners and the destination guard.
- [Everleafapp/bitcoin-quantum-tools](https://github.com/Everleafapp/bitcoin-quantum-tools): the watch-only Bitcoin
  audit and the PSBT planner.

Both are pinned dependencies (exact commits). The planner, the EVM, Solana and Starknet builders and the Safe
Transaction Builder export are new here.

## Install

Not on npm yet. From a clone:

```sh
npm ci && npm run build && npm test
```

## CLI

```sh
# What is exposed?
node dist/cli/bin.js scan 0xYourEvmAddress YourSolanaAddress bc1q... 0x0YourStarknetAccount

# The plan, with unsigned transactions written into a new directory
node dist/cli/bin.js plan 0xYourEvmAddress YourSolanaAddress 0x0YourStarknetAccount bc1q... \
  --to-evm 0xYourLeafVault --to-solana YourSolanaLeafVault \
  --to-starknet 0xYourLeafAccount --to-bitcoin bc1qFreshAddressFromYourWallet \
  --out my-plan
```

`--help` lists every option. `--no-build` plans without reading fees; `--json` prints the whole plan.
`--dest-kind solana=address` (or `evm=`, `starknet=`) says a destination is an ordinary wallet of your own: allowed,
with a warning that it is not hash-based. `--safe 0xYourSafe` builds a Safe Transaction Builder file for a Safe you
scanned (see below).

What you get per step:

| Family | Payload | How to use it |
| --- | --- | --- |
| EVM | `request` (eth_sendTransaction shape) and `unsignedSerialized` (0x02…) | paste the request into a wallet, or give the raw bytes to a signer |
| Solana | base64 unsigned transaction | sign within about a minute (its blockhash expires), or plan again |
| Solana with tokens | `solana-legacy-batch`: several base64 unsigned transactions, token moves first, SOL last | sign and send them in order, within about a minute |
| Starknet | `calls` (STRK and ETH `transfer`) | `account.execute(calls)` in starknet.js, or your wallet's send |
| Bitcoin | PSBT (BIP-174) | load into your wallet or hardware signer, check, sign there |
| EVM, your Safe | Safe Transaction Builder batch file (`*-safe-tx-builder.json`) | Safe app, Transaction Builder, "Upload a JSON file"; the owners review and sign |

## Destination guard

A Leaf Vault address can be computed for any chain, but it only belongs to someone on a chain where the vault
factory (EVM) or program (Solana) is deployed. On any other chain nobody can ever sign for it, and coins sent there
are stuck. quantum-move 0.1.0 accepted such destinations; 0.2.0 refuses them.

1. **In the planner, no network** (`src/core/guard.ts`, the same codes and messages as quantum-kit's
   `checkDestinationStatic`, kept in step by a test): a Leaf Vault on an EVM chain without the factory
   (`NO_VAULT_FACTORY`, for example Ethereum mainnet), on any Solana cluster (`NO_VAULT_PROGRAM`), or on an unknown
   chain is refused. A refused step has no destination and no transaction; the plan lists it in `refused` and in the
   warnings.
2. **Before building, reading the chain** (`src/scan/guard.ts`, quantum-kit's `checkDestination`): the factory and
   its implementation must have code; a destination with code must be a vault the factory deployed; a destination
   without code must never have sent a transaction (`DESTINATION_HAS_SENT`); a Starknet destination must answer as a
   leaf account. A chain that does not answer is a refusal (`CHAIN_UNREAD`). An empty address on a factory chain
   passes with the warning `UNVERIFIED_VAULT_ADDRESS`; `--vault-root` and `--vault-salt` prove it is your vault.

A read-only mainnet run is in [runs/2026-12-07-guard.md](runs/2026-12-07-guard.md).

## Safe multisigs

A Safe has no key of its own, so the plan lists it under "check". If a scanned EVM address is your Safe, pass
`--safe 0xYourSafe` (library: `planMoves(positions, dest, { safes: ["0x..."] })`): its steps get the vault as the
destination (through the same guard) and a [Transaction Builder](https://help.safe.global/en/articles/40841-transaction-builder)
batch file that sends the Safe's native balance. The file follows the Transaction Builder's batch format (version
"1.0", checksum computed the way the app computes it); it has not yet been imported in the Safe app by us. The value
is the balance at scan time: plan again if it changes. The Safe's owner keys are what really control it, so scan
them too.

## Library

```js
import { scanAll, planMoves, checkPlanDestinations, buildUnsigned } from "@everleaf/quantum-move";

const { positions } = await scanAll(["0x...", "0x0...starknet"]);
const plan = planMoves(positions, { evm: "0xVault", starknet: "0xLeafAccount" });   // static guard included
await checkPlanDestinations(plan);  // live guard: drops any destination the chain says is unsafe
await buildUnsigned(plan);          // fills step.unsigned with fresh fees, nonce, blockhash
```

The browser-safe part (detection, planner, builders, no network and no Node APIs) is its own entry:

```js
import { planMoves, guardDestination, buildEvmTransfer, buildSolanaTransfer, buildStarknetMove, buildSafeBatch } from "@everleaf/quantum-move/core";
```

See [`examples/`](examples).

## Starknet

A Starknet account's key is hidden until the account is deployed, and readable after. The scanner is
quantum-kit's (one set of rules for every Everleaf tool). StarkWare proposed a
quantum-resistant layer of its own on 2026-12-03 (not yet voted). Details, dated, in
[docs/STARKNET.md](docs/STARKNET.md).

## Limits

- Moves native coins, STRK/ETH on Starknet, and SPL Token and Token-2022 balances on Solana. ERC-20 tokens and NFTs
  are not built.
- Solana tokens: each is moved with `TransferChecked` into the destination's associated token account (created when
  missing; its rent is paid from the source), and source accounts the plan empties are closed so their rent goes to
  the destination. Wrapped SOL is unwrapped to the destination. Not moved, with a note saying why: frozen accounts,
  paused mints, non-transferable tokens, mints with a transfer hook (it needs extra accounts this planner does not
  resolve), and mints whose new accounts start frozen when the destination has no account for them yet. Transfer
  fees and a mint's permanent delegate are listed as notes. Confidential (encrypted) balances are not moved.
  Tested end to end on a local validator (`scripts/e2e-solana-tokens-local.sh`, run in
  [runs/2026-12-08-solana-tokens.log](runs/2026-12-08-solana-tokens.log)).
- Hidden Bitcoin coins are listed in the plan; the PSBT covers the exposed ones.
- The EVM fee reserve is a worst case (2 × base fee + tip); what isn't used stays in the source address.
- The dead man's switch is a [design](docs/DEAD-MANS-SWITCH.md), not code.
- Nobody can break these keys today. The point is to move calmly, before anyone can.

## License

MIT, see [LICENSE](LICENSE). Security reports: see [SECURITY.md](SECURITY.md).
