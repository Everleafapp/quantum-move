# Starknet: what is exposed, and where to move

*Written 2026-12-07.*

A Starknet account is a contract. Its address is a hash of the account class, a salt and the constructor arguments,
and those arguments hold the signer's public key. So:

| Account state | Public key visible? | This tool says |
| --- | --- | --- |
| Not deployed yet (funds sent to a counterfactual address) | no, only the hash | hidden |
| Deployed, standard signer (Stark-curve ECDSA) | yes: in the deploy transaction, and most accounts return it from a view function | exposed |
| Deployed leaf account (hash-based one-time signer) | the signer is a Merkle root of one-time keys, not a curve key | vault (safe) |
| A contract with no readable key and no transactions | n/a | contract (check who controls it) |

The Stark curve is an elliptic curve. A large enough quantum computer running Shor's algorithm would break it the
same way it would break secp256k1 or ed25519. No such machine exists today.

## The news, dated

On **2026-12-03** StarkWare proposed a quantum-resistant layer of its own: hash-based signatures, a withdrawal delay
and a guardian, with STRK staying the token. The proposal talks of a testnet in about 45 days and a mainnet in Q1
2027. **It has not been voted on.** Plans can change; check StarkWare's own posts for the current state.

## What is safe on Starknet today

- Starknet's proofs (STARKs) rest on hashes, not on elliptic curves.
- Accounts are programmable, so an account can switch to a hash-based signer without changing its address. The
  Everleafapp/leaf-account-starknet contract does this (beta, testnet only).
- Standard accounts still sign with the Stark curve. Until they move to a hash-based signer, treat a deployed
  account's key as exposed.

## How a Starknet move works here

The plan for an exposed Starknet account is one multicall: `transfer` of STRK (minus a fee reserve, 1 STRK by
default) and ETH to the destination. You paste the calls into your wallet or run them with starknet.js
(`account.execute(calls)`); nothing is signed by this tool.

Leaf accounts are recognised by their `signer_info()` view (through quantum-kit's scanner), or by class hashes you list with `--safe-class`.
