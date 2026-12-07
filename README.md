# quantum-move

Find which of your keys are already exposed on-chain, and get an ordered plan to move what they hold to a safe
place, as **unsigned** transactions and PSBTs for your own wallet.

- **Chains:** every EVM chain in quantum-kit (Ethereum, Base, BNB Chain, Arbitrum, ...), Solana, Bitcoin and
  **Starknet**.
- **Exposure:** a public key is "exposed" once it can be read on-chain: an EVM account that has sent, any Solana
  address, Taproot and spent Bitcoin addresses, a deployed Starknet account.
- **Plan:** exposed keys first (largest known value first), then hidden keys that hold something (move them in one
  transaction, because the first send reveals the key), then contracts to check by hand.
- **Safe places:** a Leaf Vault (EVM, Solana), a Starknet leaf account, fresh never-used Bitcoin addresses (BIP-360
  addresses once that soft fork is active; it is not today).
- **Output:** EIP-1559 wallet requests and raw unsigned bytes, Solana unsigned transactions, Starknet multicalls,
  Bitcoin BIP-174 PSBTs. **Nothing is signed or broadcast.**

> **Beta, not audited.** Check every transaction in your own wallet before you sign it: the destination, the amount
> and the fee. This tool can't see your wallet and can't know which addresses are really yours.

It never asks for a private key, seed or recovery phrase. If you paste one anyway it is refused before any network
call and never echoed back.

Made by [Everleaf](https://everleaf-app.xyz). Node 20.19+. The website version is at
[everleaf-app.xyz/move](https://everleaf-app.xyz/move).

## Built on

- [Everleafapp/quantum-kit](https://github.com/Everleafapp/quantum-kit): the EVM and Solana exposure scanner.
- [Everleafapp/bitcoin-quantum-tools](https://github.com/Everleafapp/bitcoin-quantum-tools): the watch-only Bitcoin
  audit and the PSBT planner.

Both are pinned dependencies (exact commits). The Starknet scanner, the planner and the EVM, Solana and Starknet
builders are new here.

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

What you get per step:

| Family | Payload | How to use it |
| --- | --- | --- |
| EVM | `request` (eth_sendTransaction shape) and `unsignedSerialized` (0x02…) | paste the request into a wallet, or give the raw bytes to a signer |
| Solana | base64 unsigned transaction | sign within about a minute (its blockhash expires), or plan again |
| Starknet | `calls` (STRK and ETH `transfer`) | `account.execute(calls)` in starknet.js, or your wallet's send |
| Bitcoin | PSBT (BIP-174) | load into your wallet or hardware signer, check, sign there |

## Library

```js
import { scanAll, planMoves, buildUnsigned } from "@everleaf/quantum-move";

const { positions } = await scanAll(["0x...", "0x0...starknet"]);
const plan = planMoves(positions, { evm: "0xVault", starknet: "0xLeafAccount" });
await buildUnsigned(plan);          // fills step.unsigned with fresh fees, nonce, blockhash
```

The browser-safe part (detection, planner, builders, no network and no Node APIs) is its own entry:

```js
import { planMoves, buildEvmTransfer, buildSolanaTransfer, buildStarknetMove } from "@everleaf/quantum-move/core";
```

See [`examples/`](examples).

## Starknet

A Starknet account's key is hidden until the account is deployed, and readable after. StarkWare proposed a
quantum-resistant layer of its own on 2026-12-03 (not yet voted). Details, dated, in
[docs/STARKNET.md](docs/STARKNET.md).

## Limits

- Moves native coins (and STRK/ETH on Starknet). Tokens (ERC-20, SPL, NFTs) are named in the notes but not built.
- Hidden Bitcoin coins are listed in the plan; the PSBT covers the exposed ones.
- The EVM fee reserve is a worst case (2 × base fee + tip); what isn't used stays in the source address.
- The dead man's switch is a [design](docs/DEAD-MANS-SWITCH.md), not code.
- Nobody can break these keys today. The point is to move calmly, before anyone can.

## License

MIT, see [LICENSE](LICENSE). Security reports: see [SECURITY.md](SECURITY.md).
