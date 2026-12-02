#!/usr/bin/env bash
# Deploy VoxShield's registry on NPCI's DRUNIX test network and run the two-bank scenario on a real ledger.
# Needs Linux + Docker + Go + jq + Node 18+ (e.g. GitHub Codespaces with the repo-root .devcontainer). ~6 GB disk.
# Run from the repo root:  bash drunix/deploy/drunix_testnet.sh
set -euo pipefail
VX="$(cd "$(dirname "$0")/.." && pwd)"
DRUNIX="${DRUNIX_DIR:-$HOME/drunix}"
CC="$VX/chaincode/voxshield-registry"

[ -d "$DRUNIX" ] || git clone --depth 1 https://github.com/npci/drunix "$DRUNIX"
(cd "$CC" && npm install --omit=dev --no-audit --no-fund)

cd "$DRUNIX"
make peer orderer configtxgen configtxlator osnadmin cryptogen discover ledgerutil
export PATH="$DRUNIX/build/bin:$PATH"
cd drunix-network/test-network
./network.sh prereq || true
./network.sh up createChannel -c voxchannel
./network.sh deployCC -c voxchannel -ccn voxshield -ccp "$CC" -ccl javascript -cccg "$CC/collections_config.drunix-test.json"

# ---- run the scenario through the peer CLI (Org1 = Bank A + consortium admin, Org2 = Bank B)
export TEST_NETWORK_HOME="$PWD" FABRIC_CFG_PATH="$DRUNIX/config" CORE_PEER_TLS_ENABLED=true
. scripts/envVar.sh
node "$VX/deploy/make_args.js" > /tmp/vx_args.json
A() { jq -r ".$1" /tmp/vx_args.json; }
invoke() { local org=$1; shift; setGlobals "$org" 0; parsePeerConnectionParameters 1 2
  peer chaincode invoke -o localhost:7050 --ordererTLSHostnameOverride orderer.example.com --tls --cafile "$ORDERER_CA" \
    -C voxchannel -n voxshield "${PEER_CONN_PARMS[@]}" --waitForEvent -c "$(jq -nc --arg f "$1" --argjson a "$2" '{function:$f,Args:$a}')"; }
query() { setGlobals "$1" 0; peer chaincode query -C voxchannel -n voxshield -c "$(jq -nc --arg f "$2" --argjson a "$3" '{function:$f,Args:$a}')"; }

echo "== NPCI/admin sets the consortium policy";   invoke 1 InitLedger "$(jq -nc --arg p "$(A policy)" '[$p]')"
echo "== Bank A and Bank B register detectors";    invoke 1 RegisterDetector "$(jq -nc --arg k "$(A pub1)" '["vx-onprem-1",$k,"sha256:voxshield-v3","cal-2026-11"]')"
                                                    invoke 2 RegisterDetector "$(jq -nc --arg k "$(A pub2)" '["vx-onprem-1",$k,"sha256:voxshield-v3","cal-2026-11"]')"
echo "== Bank A notarises a signed SYNTHETIC verdict"; invoke 1 NotariseVerdict "$(jq -nc --arg r "$(A record)" --arg s "$(A sig)" '[$r,$s]')"
echo "== Bank A shares the attack signal";          invoke 1 PublishSignal "$(jq -nc --arg id "$(A recordId)" --arg fp "$(A fpBankA)" '[$id,$fp,"fake-relative-urgent-money"]')"
sleep 3
echo "== Bank B: same voice, different sentence ->"; query 2 QueryThreat "$(jq -nc --arg fp "$(A fpBankB)" '[$fp]')"
echo "== Bank B: unrelated voice ->";                query 2 QueryThreat "$(jq -nc --arg fp "$(A fpOther)" '[$fp]')"
echo "== Anyone verifies Bank A's record ->";        query 2 VerifyRecord "$(jq -nc --arg r "$(A record)" '[$r]')"
echo "Done. Tear down with: (cd $DRUNIX/drunix-network/test-network && ./network.sh down)"
