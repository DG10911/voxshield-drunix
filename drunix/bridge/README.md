# Live bridge: VoxShield → DRUNIX

This is the bank-side gateway that connects the VoxShield detection engine to the DRUNIX chaincode with **real audio and real verdicts**. Nothing is hand-written.

```
call audio ─► VoxShield /api/analyze (on-prem) ─► verdict + scores + language
          └─► live voice fingerprint (XLS-R layers 3–6, G.711 round trip, 256-bit SimHash)
                    └─► evidence.build_record + Ed25519 signature (backend/evidence.py)
                              └─► chaincode: QueryThreat → NotariseVerdict → PublishSignal (ledger_run.js)
```

## Recorded live run (3 Dec 2026): `live_run_ledger_output.txt`

| Bank | Audio | VoxShield (live) | Registry before acting | Shared? |
|---|---|---|---|---|
| A | AI voice note, Hindi "family emergency" | SYNTHETIC 0.75 | no match | ✔ signal |
| B | **same AI voice**, different script ("digital arrest") | SYNTHETIC 0.75 | **MATCH 0.914** → step-up | ✔ |
| C | **same AI voice engine, Tamil** ("bank officer") | SYNTHETIC 0.75 | **MATCH 0.797** → step-up | ✔ |
| C | different AI voice, English KYC/OTP scam | SYNTHETIC 0.97 | no match (correct) | ✔ |
| B | real human customer, Hindi (IndicVoices) | HUMAN 0.39 | no match | ✘ policy keeps it private |
| A | Gnani AI voice | HUMAN 0.36, **missed by the detector** | no match | ✘ |

The last row is a real limitation, kept on purpose. DRUNIX can only share what the detector catches, and the live detector misses this commercial Indian TTS. Closing that gap is on the roadmap.

All 6 records were signed in Python and verified by the JavaScript chaincode. The regulator saw `6 verdicts · SYNTHETIC 4 · HUMAN 2 · by language and bank`, with no fingerprints. An edited record was flagged by `VerifyRecord`.

## Fingerprint quality (live model, measured)
Calibrated on 540 Gnani AI-voice clips (54 voices, 10 languages) after a G.711 phone-codec round trip. Config: `backend/artifacts/fingerprint_config_live.json`, threshold 58/256 bits.

| | Same voice, different sentence, re-identified | Different voices wrongly matched |
|---|---|---|
| Calibration voices | 58% | 0.3% |
| **Voices never seen in calibration** (2-fold, by voice) | **67%** | **1.3%** |

## Run it
```bash
cd drunix/chaincode/voxshield-registry && npm install && cd ../../..
node drunix/bridge/ledger_run.js drunix/bridge/live_run.json     # replay the recorded live evidence on the real chaincode
python drunix/bridge/test_canonical_parity.py                    # Python ↔ JS signature parity (needs node)
# full live run (needs the VoxShield API on :8000 and the XLS-R checkpoint):
python drunix/bridge/voxshield_to_drunix.py drunix/bridge/scenario.json drunix/bridge/live_run.json
```

*Found and fixed through this live run: Python serialised a detector score of exactly `1.0` as `1.0` while JavaScript writes `1`, so a valid signature failed. `canonical()` now formats numbers exactly like JSON.stringify, and `test_canonical_parity.py` locks this in.*
