#!/usr/bin/env bash
# Token moves end to end on a fresh local validator, with throwaway keys made for the run and deleted after.
#   scripts/e2e-solana-tokens-local.sh [runs/<date>-solana-tokens.log] [fixtures.json]
# Needs solana-test-validator, solana-keygen, solana and spl-token (CLI 5.x) on PATH, and npm deps installed.
# Nothing touches a public cluster.
set -euo pipefail
cd "$(dirname "$0")/.."
LOG="${1:-runs/$(date -u +%F)-solana-tokens.log}"
FIXTURES="${2:-}"
PORT="${RPC_PORT:-38899}"
RPC="http://127.0.0.1:$PORT"
if curl -s -m 2 "$RPC" >/dev/null 2>&1; then echo "port $PORT is busy: set RPC_PORT" >&2; exit 1; fi
WORK="$(mktemp -d)"
trap 'kill "${VPID:-}" 2>/dev/null || true; rm -rf "$WORK"' EXIT

for k in owner dest hook delegate aux; do solana-keygen new --no-bip39-passphrase --silent -o "$WORK/$k.json" >/dev/null; done
solana config set --config "$WORK/config.yml" --url "$RPC" --keypair "$WORK/owner.json" >/dev/null
solana-test-validator --reset --quiet --ledger "$WORK/ledger" --rpc-port "$PORT" --faucet-port $((PORT + 1001)) \
  --gossip-port $((PORT - 898)) --dynamic-port-range $((PORT - 799))-$((PORT - 700)) &
VPID=$!
for _ in $(seq 1 60); do
  curl -s -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' "$RPC" | grep -q '"ok"' && break
  sleep 1
done
solana --config "$WORK/config.yml" airdrop 10 >/dev/null
npx tsc -p tsconfig.test.json
{
  echo "# $(date -u +%FT%TZ) local solana-test-validator $(solana-test-validator --version | cut -d' ' -f2), $(spl-token --version)"
  node build/scripts/e2e-solana-tokens.js "$RPC" "$WORK" ${FIXTURES:+"$FIXTURES"}
} 2>&1 | tee "$LOG"
