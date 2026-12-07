# Dead man's switch: design (not built)

Status: **design only.** Nothing in this repository runs a dead man's switch today. This page is here so the idea
can be reviewed before any code is written.

## The goal

If the owner of a wallet stops showing up (lost device, illness, death), funds under an exposed key should still end
up somewhere safe, without anyone holding the owner's key, and without a single company being able to take them.

## Building blocks that already exist

- **Leaf Vault** (EVM, Solana): a contract wallet controlled by hash-based one-time keys, with a guardian that can
  start a recovery after a delay. See Everleafapp/contracts and Everleafapp/leaf-vault-solana.
- **Starknet leaf account**: an account contract with a hash-based signer, a guardian and a withdrawal delay
  (Everleafapp/leaf-account-starknet, testnet only).
- **This planner**: knows which addresses are exposed and where their funds should go.

## Design

1. **Check-in.** The owner proves they are alive by signing a tiny "heartbeat" with their vault's own one-time key
   (or any of their wallets) every N days. The heartbeat is a call to the vault (`heartbeat()`), so the record is
   on-chain and needs no server.
2. **Timer.** The vault stores `lastHeartbeat` and an owner-chosen `inactivityPeriod` (for example 180 days, never
   less than 30).
3. **Trigger.** After `lastHeartbeat + inactivityPeriod`, the guardian (a second, hash-based key the owner set up,
   for example held by a family member) may call `startInheritance(beneficiary)`. This starts the vault's existing
   recovery delay (for example 14 days) and emits an event.
4. **Last chance.** During the delay, any heartbeat from the owner cancels it.
5. **Move.** After the delay, the vault moves its holdings to the beneficiary named when the switch was set up. The
   beneficiary can't be changed by the guardian, only by the owner.

What it can't do: move funds that are NOT in a vault. A plain exposed key has no on-chain timer. For those, the plan
from this tool is the best we can offer: move them into a vault first, then the switch covers them.

## Off-chain helper (optional)

A small script that, given the plan, reminds the owner by email or push before the inactivity period ends. It reads
public data only and holds no key.

## Risks to review before building

- A guardian and a beneficiary who collude could wait out an owner who is merely offline. The delay and the
  owner-only beneficiary limit that, but long trips need a longer inactivity period.
- Heartbeats spend one-time leaves. 180-day heartbeats use two leaves a year, which is fine for trees of 1024 leaves.
- Laws on inheritance differ by country; this is a technical tool, not a will.
