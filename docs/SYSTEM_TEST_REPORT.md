---
title: "VoxShield on DRUNIX — System Test Report"
subtitle: "Team KAVACH (STU0559) · Citi × NPCI DRUNIX Hackathon 2026 · CHL-7007 · 3 December 2026"
---

# 1. Summary

| Area | Result |
|---|---|
| DRUNIX chaincode | **7 / 7** consortium tests pass |
| Python ↔ JavaScript signing parity | **Pass**, 17 edge-case numbers (new regression test) |
| **Live bridge** (real audio → VoxShield → signed record → chaincode) | **6 / 6** records verified. Same AI voice matched across banks at **0.914** (different script) and **0.797** (Tamil); all 5 AI voices caught, real human kept private |
| Live voice fingerprint | **67%** same-voice re-identification at **1.3%** false matches, on voices never seen in calibration |
| **Detection engine, final** (130 fresh clips) | AUC **0.98**; clones caught **53 / 55**; real voices wrongly flagged **3 / 75**; ElevenLabs **28 / 30** (was 0 / 20) |
| Detection, 250-clip batch, 11 languages | AUC **0.63 → 0.97** after adding the XLS-R embedding head |
| Input types | **16 / 16** files analysed correctly across 8 formats, including 8 kHz G.711 phone audio and browser-mic WebM |
| Streaming | Live WebSocket over G.711 works; AI clip flagged in the first 3-second window |
| Language ID | Whisper-small **69% top-1, 84% top-3** on 160 labelled clips, 11 languages |
| Speech recognition | **Bhashini CER 4.7%** over 10 languages (Whisper-small 92%, usable only for en/hi) |
| **Bhashini services** | **12 / 14 working live**; VoxShield catches Bhashini TTS and IndicF5 clones |
| Speaker verification | XLS-R embedding EER **14.1%** on unseen speakers (placeholder 20.1%); the clone check rejects clones that voiceprints accept |
| Other suites | Console 22 / 22 · SaaS API 8 / 8 |
| UMI sandbox | DvP flow and RTSP bank APIs tested, 3 findings reported |

*Environment: MacBook (8 GB RAM, Apple MPS), VoxShield API on localhost, Bhashini live keys, chaincode on the in-memory ledger that enforces private-collection access like a peer.*


# 1b. Rigorous re-test of the final system (3 Dec, evening)

The 60-clip checks were too small, so the system was re-tested on a **250-clip batch** spanning 11 languages and 6 sources, using clips never used before. The final rule was then confirmed on **130 further fresh clips**.

## Detection: what the batch exposed, and the fix

| Source (250-clip batch) | Before: caught / real flagged | After the XLS-R embedding head |
|---|---|---|
| ElevenLabs clones (20) | **0 caught** | all 20 escalated (review band) |
| Gnani Indian TTS clones (80) | 7 caught | 80 escalated, 24 HIGH |
| In-the-Wild fakes (20) | 19 | 19 |
| Real Indian speech, IndicVoices (80) | **12 wrongly HIGH (15%)** | **4 (5%)** |
| Other real voices (40) | 0 | 0 |
| **Combined AUC** | **0.63** | **0.97** |

**The fix:** a logistic head on hidden layers 6–9 of the XLS-R model already loaded on the GPU. It was trained on 2,170 clips disjoint from every test set (Gnani, ElevenLabs, In-the-Wild, GaryStafford, IndicVoices, LJSpeech).

**Generalisation, leave-one-source-out** (the source is never seen in training):

| Held-out source | AUC | EER |
|---|---|---|
| Gnani | 0.99 | 3.3% |
| ElevenLabs | 0.99 | 3.8% |
| GaryStafford | 0.99 | 3.4% |
| In-the-Wild | 0.82 | 29% |

The final score is half the head and half the earlier 3-detector mean. When the head is at least 0.90 confident, the call escalates to HIGH. That escalation rule was chosen on the batch, so it was **confirmed on 130 fresh clips** before adoption:

| Fresh confirmation set (130) | Result |
|---|---|
| ElevenLabs clones | **28 / 30 HIGH** |
| GaryStafford and In-the-Wild fakes | 25 / 25 HIGH |
| Real voices: In-the-Wild, GaryStafford, LJSpeech | 35 / 35 passed |
| Real Indian speech | 37 / 40 passed (3 wrongly HIGH) |
| **AUC** | **0.984** |

Speed: XLS-R now runs on the Apple GPU (identical scores to the CPU path, 2.3× faster). Median **2.5 s per call**, p90 3.5 s.

## Language ID, 160 clips with known language

Top-1 **69%**, top-3 **84%**. Strong: Tamil 15/16, Malayalam 15/16, Telugu 14/16, Kannada 13/16, Hindi 13/16, English 8/8. Weak: Assamese 0/8 (4/8 in top-3) and Punjabi 4/16 (13/16 in top-3).

## Speech-to-text, character error rate against the known source text

| | hi | en | ta | te | pa | mr | gu | ml | bn | kn | **mean** |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **Bhashini** | 2% | 0% | 1% | 2% | 2% | 3% | 5% | 5% | 9% | 18% | **4.7%** |
| Whisper-small | 12% | 0% | 30% | wrong script | wrong script | 28% | wrong script | fails | fails | wrong script | 92% |

Bhashini is the speech-to-text engine. Whisper is an optional English/Hindi fallback only.

## Speaker enrolment and verification (In-the-Wild, unseen speaker group)

| Embedding | EER | False accept / false reject at the tuned threshold | AI clone of the person accepted |
|---|---|---|---|
| Previous placeholder | 20.1% | — | 16.7% |
| WavLM-SV | 16.6% | 20.6% / 14.1% | 73.1% |
| **XLS-R layers 3–6 (deployed)** | **14.1%** | 29.2% / 5.1% | 25.0% |

`/api/speaker/verify` returns **REJECT_SPOOF** for a clone that matches the voiceprint. In the API test, the Obama and Sanders clones scored 0.95 and 0.99 on the clone check and were rejected. Speaker verification alone is weak on this noisy celebrity data, and a 1-clip enrolment can reject genuine users. **Use 2 or more enrolment clips**; a production model needs DGX training on Indian phone audio.

## Live bridge re-run on the final detector

All five AI voices were caught (0.75–0.99), including a Gnani clip **held out from training**. The same voice was matched across banks (0.914 and 0.797). The real human was HUMAN (0.20) and not shared. The regulator saw SYNTHETIC 5 · HUMAN 1.

## Operational fixes found by this testing

1. `~/.config/voxshield.env` pins an **old detector list** (Deepfake-V2 + DistilHuBERT, no XLS-R), which silently disabled the new head. `backend/run_api.sh` now ignores it unless `VOXSHIELD_KEEP_MODELS=1`.
2. After the Mac restarted, the shell no longer loaded the Bhashini keys, so Bhashini silently ran in **mock mode**. `run_api.sh` now loads `~/.config/bhashini.env`.
3. Detectors are now loaded one at a time before the parallel pass, as hardening against import-lock deadlocks.


# 1c. Bhashini, every integrated service tested live (4 Dec 2026)

| Service | Live result |
|---|---|
| Speech-to-text (batch) | hi / ta / en near word-perfect; **mean CER 4.7% over 10 languages** (§1b) |
| Speech-to-text (streaming, WebSocket) | Word-perfect Hindi, 11 s for a 9 s clip |
| Translation (hi→en, en→hi, ta→en) | Accurate, about 0.8 s |
| Transliteration (en↔hi) | Correct |
| Text-to-speech, hi / ta / en | Works. **VoxShield flags all three as AI (HIGH)** |
| **IndicF5 voice cloning** | Works. **VoxShield flags the clone as AI (HIGH)**, a red-team pass against an Indian generator never used in training |
| Audio language detection | **11 / 12** (Punjabi heard as Hindi); labels Indian-accented English as Malayalam, so Whisper's language is used instead |
| Text language detection | 5 / 6 (Hindi labelled Maithili, a close language) |
| Named-entity recognition | Person, place and organisation all tagged correctly |
| Speaker diarization | IISc service down on Bhashini's side (DHRUVA-101). The **OSS service works** and split two voices correctly; the code now falls back automatically |
| Language diarization (NITK) | HTTP 500 from Bhashini (their side) |
| Speaker enrolment + verification (IIT Dharwad) | Enrolled; same voice, new sentence **verified (0.86)**; different voice and IndicF5 clone **not matched** ("Speaker not found", now handled as a no-match) |
| Denoiser | SNR **7 → 17 dB** on noisy real speech |
| OCR (printed) | Mostly right ("KYC" → "nYo") |
| Keyword spotting, lip-sync | Catalogued, not integrated |

**Fixed while testing:**

1. Campus DNS (`172.18.176.112`) could not resolve `dhruva-api.bhashini.gov.in`, so every inference call failed. The client now falls back to DNS-over-HTTPS (Google, then Cloudflare) and pins the IP for Bhashini hosts only. TLS still verifies the real certificate.
2. The local quota counter charged calls that never reached Bhashini. It now charges only when the server answers.
3. The verification "no-match" (HTTP 400) no longer crashes the call.
4. Speaker diarization falls back automatically to the service that works.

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

1. Fakes in the style of In-the-Wild remain the head's weak spot when unseen (AUC 0.82), though the older detectors still catch them (95%). Real Indian speech is still wrongly flagged 3/40, Marathi most often. Next step: retraining on the DGX with phone-codec Indic data.
2. The multi-organisation network runs on the in-memory ledger. A live DRUNIX run needs sandbox access; the deploy script is ready.
3. Language ID is weak for Assamese and Punjabi, and Bhashini's language detection mislabels Indian-accented English as Malayalam (Whisper's language is used instead). Speaker verification is decision support only (EER 14%).
4. All tests ran on one 8 GB laptop: 60 + 60 + 250 + 130 labelled clips plus 2,170 training clips. These are prototype numbers, not production accuracy.
