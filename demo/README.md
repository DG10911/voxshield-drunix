# Demo — VoxShield on DRUNIX

**A clone caught at one bank protects every bank — without sharing a single second of audio.**

| | |
|---|---|
| ▶ **Watch (46 s video)** | [`voxshield-drunix-demo.mp4`](voxshield-drunix-demo.mp4) |
| 🌐 **Interactive replay** | https://dg10911.github.io/voxshield-drunix/demo/ (also open `index.html` locally) |
| 🧾 **Real captured output** | [`demo_output.txt`](demo_output.txt) · [`test_output.txt`](test_output.txt) |

![Demo still](demo_still.jpg)

## What happens (12 steps, real chaincode)

1. **NPCI** creates the consortium: Banks A–C, a regulator, and the rule that only `SYNTHETIC ≥ 0.7` is shared.
2. Each **bank registers** its on-prem VoxShield engine (signing key, model hash, calibration version).
3. **Bank A**: a cloned "son" asks for money in Hindi → on-prem verdict `SYNTHETIC 0.91`.
4. Bank A **notarises** an Ed25519-signed evidence record (audio hash only — no audio, no phone number).
5. The voice fingerprint is **shared** as an attack signal in a private collection (member banks only).
6. **Bank B** gets a new call — different words, same cloned voice — and queries the registry.
7. **MATCH 0.777** → step-up verification before any UPI transfer. Bank B is protected by Bank A's detection.
8. **Bank C**: an unrelated Tamil voice → no match (no false alarm).
9. Bank C tries to share a phone number → `POLICY_REJECTED` (data minimisation in chaincode).
10. The regulator tries to read fingerprints → `ACCESS_DENIED`.
11. Someone edits Bank A's record to `HUMAN` → `VerifyRecord` detects the tampering.
12. The regulator reads **aggregates only**.

## Run it yourself (under a minute, Node 18+)

```bash
cd drunix/chaincode/voxshield-registry && npm install && npm test   # 7/7 consortium tests
cd ../../.. && node drunix/sim/demo.js                              # the 3-bank story above
```

On a real DRUNIX test network (Linux + Docker, e.g. GitHub Codespaces): `bash drunix/deploy/drunix_testnet.sh`.

*The replay page animates the exact output in `demo_output.txt`. Fingerprints come from real Gnani AI voices; no audio is stored in this repository.*
