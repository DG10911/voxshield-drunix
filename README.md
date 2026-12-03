# VoxShield on DRUNIX

A verifiable voice-deepfake evidence and fraud-signal registry for Indian banking.
Team KAVACH · Citi × NPCI DRUNIX Hackathon · CHL-7007 (Blockchain)

> ▶ **Demo:** [46-second video](demo/voxshield-drunix-demo.mp4) · [interactive replay](https://dg10911.github.io/voxshield-drunix/demo/) · [how to run it](demo/README.md)
>
> 🔗 **Live bridge (real audio → VoxShield verdict → signed record → chaincode):** a cloned voice caught at Bank A is matched at Bank B (**0.914**) and in Tamil at Bank C (**0.797**). See [`drunix/bridge/`](drunix/bridge/README.md).


VoxShield runs **on-premises at each bank** and judges whether a caller's voice is synthetic. DRUNIX is the **trust and sharing layer**, not the detector:

1. **Notarise.** Each bank submits a *signed* evidence record. The record holds the audio's SHA-256 (never the audio), the verdict, scores, reason codes and the model version. The chaincode verifies the bank's Ed25519 signature and writes an immutable, regulator-visible record.
2. **Share.** A confident `SYNTHETIC` verdict becomes an attack signal: a 256-bit voice fingerprint, kept in a **private data collection** that only member banks can read.
3. **Protect.** Before acting on a call, any member bank can ask *"have we seen this voice before?"* (`QueryThreat`). A clone caught at Bank A protects customers at Banks B and C.
4. **Supervise.** The regulator or CERT-In observer node reads **aggregates only** (`RegulatorSummary`), never fingerprints or record-level data.
5. **Minimise.** Consent and data-minimisation rules live in chaincode. Any field outside the whitelist, such as a phone number, transcript or audio, is rejected for every member.

## Run it

No Docker needed. Node 18+.

```bash
cd drunix/chaincode/voxshield-registry && npm install && npm test   # 7 consortium tests
node drunix/sim/demo.js                                             # 3 banks + NPCI + regulator story
```

The tests and demo run the **real chaincode** against an in-memory ledger (`test/mockledger.js`). The mock behaves like a peer: an organisation outside a private collection gets no copy of the data.

## What's in here

| Path | What |
|---|---|
| `chaincode/voxshield-registry/lib/registry.js` | Contracts: `InitLedger`, `SetPolicy`/`GetPolicy` (ConsentPolicy), `RegisterDetector`, `NotariseVerdict`, `VerifyRecord`, `PublishSignal`, `QueryThreat`, `RegulatorSummary` |
| `chaincode/voxshield-registry/collections_config.json` | Private data collection `voxshieldSignals`, readable by member banks only |
| `chaincode/voxshield-registry/META-INF/statedb/couchdb/indexes/` | CouchDB indexes for analyst and regulator queries (verdict / language / time, institution / campaign) |
| `sdk/evidence.js`, `../backend/evidence.py` | Bank side: build the whitelisted record, sign it with Ed25519, compute the voice fingerprint. Python and JS produce **byte-identical** fingerprints and signatures the chaincode accepts (cross-language test passed). |
| `../backend/artifacts/fingerprint_config.json` | Shared consortium fingerprint config: XLS-R layers, centring vector, projection seed |
| `sim/demo.js`, `sim/fixture.json` | Consortium story using fingerprints of **real** Gnani AI voices (no audio included) |

## Measured, not claimed

**Live fingerprint (the model VoxShield serves, `fingerprint_config_live.json`):** same AI voice on a different sentence re-identified **67%** at **1.3%** false matches on voices never seen during calibration (58% / 0.3% on the calibration voices). Details: [`drunix/bridge/README.md`](drunix/bridge/README.md). The table below is the earlier research fingerprint.

**Voice fingerprint.** A SimHash of XLS-R (wav2vec2-xls-r-300m) layers 3–6, tested on phone-channel audio. It was measured on 540 Gnani Timbre AI clips: 10 languages, 55 voices.

| | Result |
|---|---|
| Same AI voice, **different sentence**, found by the registry | **62%** |
| Different voices wrongly matched | **~1%** |
| Registry scanned per lookup (32 × 8-bit index chunks) | ~16% |
| Different voices saying the **same sentence** that match | ~7% |

The last row behaves more like "same scam script" detection than voice matching, so treat it as campaign evidence, not voice identity. A dedicated speaker-embedding model should raise the 62%; that's the next step.

**Detection engine.** The engine's own accuracy (EER, abstention) is reported separately in `VOXSHIELD_ALL_NUMBERS.md`. Its unseen-generator gap is disclosed there, not hidden.

## Built vs designed

| Element from the proposal | Status |
|---|---|
| Chaincode: NotariseVerdict, PublishSignal, QueryThreat, ConsentPolicy, RegisterDetector | **Built + tested** |
| Ed25519-signed evidence, Python ↔ JS parity | **Built + tested** |
| Private data collection for fingerprints; regulator aggregates only | **Built + tested** (mock peer); config ready for a real network |
| CouchDB rich-query indexes | **Built** (index files); not exercised without a peer |
| Multi-org network (3 banks + NPCI + regulator) | Modelled in tests; real network needs DRUNIX sandbox access |
| KeyDB transient store, Lite Peer / Committing Peer split, stateless Validation Service | **Provided by the DRUNIX platform.** Our fingerprints are private data, so on DRUNIX they flow through the KeyDB transient store; endorsement runs on Lite Peers and validation on the VS. No chaincode changes are needed. |
| Deployment on a real DRUNIX network | **Script ready** (`deploy/drunix_testnet.sh`). Not yet run here: it needs Linux, Docker and Go (use GitHub Codespaces). |
| VoxShield → DRUNIX live bridge (real audio → verdict → signed record → QueryThreat/Notarise/Publish) | **Built + tested** (`drunix/bridge/`, recorded live run) |
| Bank gateway integration (call-time query before UPI step-up, in a bank's call flow) | **Design**. The bridge shows the exact calls. |

## Deploy on NPCI's DRUNIX test network (one command)

DRUNIX is open source ([github.com/npci/drunix](https://github.com/npci/drunix), Apache-2.0) and backwards-compatible with Fabric 2.5. Its test network has two organisations, each with a committing peer, a lite peer and a validation server, on YugabyteDB, and it deploys JavaScript chaincode.

1. Open this repo in **GitHub Codespaces**: the `.devcontainer` config at the repo root installs Docker, Go and Node.
2. Run `bash drunix/deploy/drunix_testnet.sh`. It builds DRUNIX, starts the network, deploys `voxshield` with the private collection, and plays the two-bank scenario on the real ledger: Org1 = Bank A + admin, Org2 = Bank B.

## Deploy to any Fabric / DRUNIX network (manual)

The chaincode uses the standard `fabric-contract-api` (Node, Fabric 2.5), which DRUNIX keeps as a Hyperledger Fabric fork.

```bash
peer lifecycle chaincode package voxshield.tar.gz --path drunix/chaincode/voxshield-registry --lang node --label voxshield_0.1
peer lifecycle chaincode install voxshield.tar.gz
peer lifecycle chaincode approveformyorg ... --name voxshield --version 0.1 --sequence 1 \
  --collections-config drunix/chaincode/voxshield-registry/collections_config.json
peer lifecycle chaincode commit ...   # same flags, then invoke InitLedger from the NPCI org
```

Set the organisation MSP IDs in `DEFAULT_POLICY` (`lib/registry.js`) and `collections_config.json` to the sandbox's real ones.

## Submission

- Final deck: [`docs/KAVACH_VoxShield_DRUNIX_Final.pdf`](docs/KAVACH_VoxShield_DRUNIX_Final.pdf) (editable `.pptx` alongside)
- System test report: [`docs/KAVACH_VoxShield_System_Test_Report.pdf`](docs/KAVACH_VoxShield_System_Test_Report.pdf) ([markdown](docs/SYSTEM_TEST_REPORT.md))
- Team KAVACH · Registration ID STU0559 · SRM Institute of Science and Technology, Kattankulathur
