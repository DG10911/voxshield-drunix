---
title: "VoxShield on DRUNIX — System Test Report"
subtitle: "Team KAVACH (STU0559) · Citi × NPCI DRUNIX Hackathon 2026 · CHL-7007 · 3 December 2026"
---

# 1. Summary

| Area | Result |
|---|---|
| DRUNIX chaincode | **7 / 7** consortium tests pass |
| Python ↔ JavaScript signing parity | **Pass**, 17 edge-case numbers (new regression test) |
| **Live bridge** (real audio → VoxShield → signed record → chaincode) | **6 / 6** records verified. Same AI voice matched across banks at **0.914** (different script) and **0.797** (Tamil) |
| Live voice fingerprint | **67%** same-voice re-identification at **1.3%** false matches, on voices never seen in calibration |
| Detection engine, 60 unseen labelled clips | AUC **0.75** (was 0.65); real voices wrongly flagged when decisive **1 / 27** (was 4 / 20) |
| Input types | **16 / 16** files analysed correctly across 8 formats, including 8 kHz G.711 phone audio and browser-mic WebM |
| Streaming | Live WebSocket over G.711 works; AI clip flagged in the first 3-second window |
| Language ID | Whisper-small **65%** on 26 labelled clips (was 46%), English 6 / 6 |
| Speech recognition (Bhashini) | Hindi ✔. English ✔ (was failing with HTTP 500) |
| Other suites | Console 22 / 22 · SaaS API 8 / 8 |
| UMI sandbox | DvP flow and RTSP bank APIs tested, 3 findings reported |

*Environment: MacBook (8 GB RAM, Apple MPS), VoxShield API on localhost, Bhashini live keys, chaincode on the in-memory ledger that enforces private-collection access like a peer.*

# 2. DRUNIX layer

## 2.1 Chaincode and signing

- `npm test` in `drunix/chaincode/voxshield-registry`: **7 / 7 pass**. Covers policy and detectors, signed notarisation and verification, rejection of forged evidence, the consent policy blocking over-sharing, cross-bank protection, sharing only confident SYNTHETIC verdicts, and the regulator seeing aggregates only.
- `drunix/bridge/test_canonical_parity.py`: **pass**. Python `canonical()` is byte-identical to the chaincode's for `1.0`, `0.0`, `5e-05`, `1e-7`, `1e+21`, unicode, nested arrays and objects.
- **Bug found by the live run and fixed:** a detector score of exactly `1.0` serialised as `1.0` in Python but `1` in JavaScript, so a valid signature was rejected (`INVALID_SIGNATURE`). Python now formats numbers exactly like `JSON.stringify`.

## 2.2 Live bridge (recorded run, `drunix/bridge/live_run_ledger_output.txt`)

| Bank | Real audio | VoxShield (live) | Registry before acting | Shared |
|---|---|---|---|---|
| A | AI voice note, Hindi "family emergency" | SYNTHETIC 0.75 | no match | ✔ |
| B | Same AI voice, script "digital arrest" | SYNTHETIC 0.75 | **MATCH 0.914** → step-up | ✔ |
| C | Same AI voice engine, Tamil "bank officer" | SYNTHETIC 0.75 | **MATCH 0.797** → step-up | ✔ |
| C | Different AI voice, English KYC/OTP scam | SYNTHETIC 0.97 | no match (correct) | ✔ |
| B | Real human, Hindi (IndicVoices) | HUMAN 0.39 | no match | ✘ (policy) |
| A | Gnani AI voice | HUMAN 0.36, **missed** | no match | ✘ |

What the regulator sees: 6 verdicts (SYNTHETIC 4 · HUMAN 2), by language and by bank, with no fingerprints (`ACCESS_DENIED` on fingerprint reads). An edited record is flagged by `VerifyRecord`.

## 2.3 Live voice fingerprint

The fingerprint is a 256-bit SimHash of layers 3–6 of the XLS-R model VoxShield serves, computed after a G.711 μ-law round trip. Calibration used 540 Gnani AI-voice clips (54 voices, 10 languages): 5,287 same-voice/different-sentence pairs and 140,243 different-voice pairs. Threshold: 58 bits, cross-validated.

| Evaluation | Re-identified | False matches |
|---|---|---|
| Calibration voices | 58% | 0.3% |
| **Voices never seen in calibration** (2-fold, split by voice) | **67%** | **1.3%** |

A first attempt set the threshold on all voices at 1%. On unseen voices that gave 4–7% false matches, so we tightened the calibration target to 0.1% and report the held-out figure.

# 3. Detection engine

## 3.1 Changes made today

1. **Core-3 fusion:** the score is now the plain mean of XLS-R, DistilHuBERT and the LFCC/CQCC head, the three detector families that beat chance on the earlier 405-clip corpus. No weights were fitted.
2. **Deepfake-V2 removed** from the default set. It scored real voices as more fake than AI voices (AUC 0.31–0.46). Removing it also saved memory.
3. **Startup race fixed:** concurrent `transformers` imports silently pushed one detector onto the slow fallback path (34 s per clip). Median latency is now 2.0 s per clip.

## 3.2 Validation on 60 labelled clips the new rule never saw

| | Before (60 clips) | After (60 different clips) |
|---|---|---|
| Combined AUC | 0.65 | **0.75** |
| Accuracy (MEDIUM counted as synthetic) | 55% | **67%** |
| Real voices flagged (any non-LOW) | 18 / 34 | **8 / 34** |
| Real voices flagged as HIGH (decisive calls) | 4 / 20 | **1 / 27** |
| In-the-Wild (10 real + 10 fake) | 80% | **100%** |
| ElevenLabs clones caught | 0 / 8 | **0 / 8** |
| Median time per clip | 3.5 s | **2.0 s** |

Per-detector AUC on the new clips: LFCC/CQCC head 0.82 · XLS-R 0.78 · DistilHuBERT 0.65 · acoustic-DSP 0.37 (shown as evidence only). The two sets were drawn the same way (seeds 7 and 2026) and share no clips.

# 4. Input types

| Input | AI clip | Human clip |
|---|---|---|
| WAV 16 kHz, MP3, M4A/AAC, FLAC | HIGH 0.97 | LOW 0.36–0.39 |
| OGG/Opus (WhatsApp voice note) | HIGH 0.96 | LOW 0.36 |
| WebM/Opus (browser microphone) | HIGH 0.96 | LOW 0.36 |
| **8 kHz G.711 μ-law (phone call)** | HIGH 0.97 | LOW 0.39 |
| 48 kHz stereo | HIGH 0.97 | LOW 0.39 |
| `/api/stream-analyze` (3 s windows) | HIGH, flagged at 3.0 s | LOW |
| **WebSocket `/api/ws-stream`, G.711** | 10 live windows, 0.97 throughout | 12 windows, 0.42 → 0.39 |
| Paid API `/api/v1/check` (OGG) | "LIKELY_AI" | "LIKELY_REAL" |
| `/api/consumer/check` (JSON verdict) | "Likely AI-generated" | — |

Language was detected correctly for every format (English 0.93–0.96; Hindi 0.71–0.90, lowest on G.711). `/api/consumer/check` now rejects audio uploads with a clear 422 instead of crashing with a 500.

# 5. Language and speech recognition

**Language ID:** Whisper-small replaces Whisper-tiny. On 26 labelled clips across 11 languages it scores **65%** (tiny: 46%). English 6/6, Punjabi 2/2, Telugu 2/2, Kannada 2/2, Bengali 2/2. Weak: Assamese 0/2, Gujarati 0/2, Malayalam 0/2. Language ID now runs on the Apple GPU in one encoder pass, taking 1.6 s per clip (4.9 s before).

**Fixes:**

1. Whisper's language was overwritten by the profiler's guess in the API response.
2. Requests that arrived while Whisper was still loading silently skipped language ID (two thread races).
3. Bhashini's English speech-to-text went to the Indic-only model (HTTP 500). It now routes to Bhashini's English model.
4. Bhashini speech-to-text now uses Whisper's language; Bhashini's own language detection is kept only as a second opinion.

**Transcripts (Bhashini, live):**

- English AI clip: *"Hello Sir, I am calling from SBI Customer Care. Your KYC is pending and your account will be blocked today. Please tell me the OTP you just received."*
- Hindi human clip: *"टीकाकरण के लिए मोबाइल नम्बर …"*

# 6. UMI sandbox (organiser playground)

- **DvP flow:** all 6 calls returned 200, but the bond's owner stayed `org1` after STT3 settlement. A duplicate CREATE reset our settled test trade to `MAKER_SUBMITTED`, and queries for missing records return `SUCCESS` with an empty payload.
- **RTSP bank API:** correct throughout. Issue, transfer and redeem reconcile (₹1,000 → ₹800 / ₹150); overdraft, negative amount and unknown account each get the right error.
- **Chaincode Installer:** HTTP 503 at test time. Another team's chaincode (`hissa v1.1`) is on `mychannel`, so VoxShield's chaincode can be installed once the installer is back.

# 7. Known limitations (stated, not hidden)

1. The live detector misses ElevenLabs (0/8) and the Gnani voice. DRUNIX can only share what the detector catches. Serving the DGX research model is the next step.
2. The multi-organisation network runs on the in-memory ledger. A live DRUNIX run needs sandbox access; the deploy script is ready.
3. Language ID is weak for Assamese, Gujarati and Malayalam, and Bhashini's language detection mislabels Indian-accented English as Malayalam.
4. All tests ran on one 8 GB laptop with small labelled samples (60 + 60 clips), so these are prototype numbers, not production accuracy.
