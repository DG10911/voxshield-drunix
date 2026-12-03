"""Live voice fingerprint for the DRUNIX registry, computed from the SAME XLS-R model VoxShield serves
(Gustking/wav2vec2-large-xlsr-deepfake-audio-classification, wav2vec2-large-xlsr-53 backbone).

fingerprint = SimHash(256 bits) of the centred mean of hidden layers 3-6, after an 8 kHz G.711 mu-law
round-trip (so a bank's phone audio and a recording of the same clone land close together).
Calibrate once on a corpus of AI voices:  python live_fingerprint.py --calibrate <dir_of_wavs>
"""
import glob, json, os, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "backend"))
import evidence  # noqa: E402  (shared SimHash + projection, byte-identical to drunix/sdk/evidence.js)

MODEL_ID = "Gustking/wav2vec2-large-xlsr-deepfake-audio-classification"
LAYERS = [3, 4, 5, 6]
SEED = "drunix-voxshield-live-v1"
CFG = os.path.join(ROOT, "backend", "artifacts", "fingerprint_config_live.json")
_M = None


def _model():
    global _M
    if _M is None:
        os.environ.setdefault("HF_HOME", "/Volumes/KIOXIA/voxshield/hf_cache")
        import torch
        from transformers import Wav2Vec2FeatureExtractor, Wav2Vec2Model
        ext = Wav2Vec2FeatureExtractor.from_pretrained(MODEL_ID)
        m = Wav2Vec2Model.from_pretrained(MODEL_ID).eval()
        dev = "mps" if torch.backends.mps.is_available() else "cpu"
        _M = (ext, m.to(dev), dev)
    return _M


def phone_channel(y, sr=16000):
    """8 kHz mu-law (G.711) round trip."""
    import audioop, librosa
    y8 = librosa.resample(np.asarray(y, np.float32), orig_sr=sr, target_sr=8000)
    pcm = (np.clip(y8, -1, 1) * 32767).astype(np.int16).tobytes()
    back = np.frombuffer(audioop.ulaw2lin(audioop.lin2ulaw(pcm, 2), 2), dtype=np.int16).astype(np.float32) / 32768
    return librosa.resample(back, orig_sr=8000, target_sr=sr)


def embed(y, sr=16000, max_s=8.0):
    import torch
    ext, m, dev = _model()
    y = phone_channel(np.asarray(y, np.float32)[: int(sr * max_s)], sr)
    x = ext(y, sampling_rate=16000, return_tensors="pt").input_values.to(dev)
    with torch.inference_mode():
        hs = m(x, output_hidden_states=True).hidden_states
    return torch.stack([hs[i][0].mean(0) for i in LAYERS]).mean(0).float().cpu().numpy()


def fingerprint_audio(path_or_array, sr=16000, cfg=None):
    import librosa
    cfg = cfg or json.load(open(CFG))
    y = librosa.load(path_or_array, sr=16000)[0] if isinstance(path_or_array, str) else path_or_array
    v = embed(y, 16000)
    return evidence.fingerprint(v, np.asarray(cfg["centre"], np.float64), cfg["seed"])


def calibrate(folder, out=CFG):
    """Embed every clip, centre, then measure same-voice/different-sentence re-identification vs false matches."""
    import librosa
    files = sorted(glob.glob(os.path.join(folder, "*.wav")))
    t0, vecs, keys = time.time(), [], []
    for i, f in enumerate(files):
        name = os.path.basename(f)[:-4].split("_")          # e.g. bn_t00_v25_dhruva
        vecs.append(embed(librosa.load(f, sr=16000)[0]))
        keys.append(("_".join(name[2:]), "_".join(name[:2])))  # (voice, language+sentence)
        if i % 50 == 0: print(f"  embedded {i}/{len(files)}  {time.time()-t0:.0f}s", flush=True)
    V = np.stack(vecs); centre = V.mean(0)
    np.savez(os.path.join(ROOT, ".context", "live_fp_embeddings.npz"), V=V, keys=np.array(keys))
    fps = [evidence.fingerprint(v, centre, SEED) for v in V]
    bits = np.array([[int(c, 16) for c in fp] for fp in fps], dtype=np.uint8)
    unpack = np.unpackbits(bits.astype(np.uint8)[:, :, None], axis=2)[:, :, 4:].reshape(len(fps), -1)  # hex nibble -> 4 bits
    D = (unpack[:, None, :] != unpack[None, :, :]).sum(-1)
    same, diff = [], []
    for i in range(len(fps)):
        for j in range(i + 1, len(fps)):
            if keys[i][0] == keys[j][0] and keys[i][1] != keys[j][1]: same.append(D[i, j])
            elif keys[i][0] != keys[j][0]: diff.append(D[i, j])
    same, diff = np.array(same), np.array(diff)
    best = None
    for t in range(40, 129):
        fmr = float((diff <= t).mean())
        if fmr <= 0.01: best = (t, float((same <= t).mean()), fmr)
    t, tpr, fmr = best
    cfg = {"model": MODEL_ID, "layers": LAYERS, "seed": SEED, "channel": "G.711 mu-law 8 kHz round trip", "max_seconds": 8.0,
           "centre": [round(float(x), 6) for x in centre], "dim": int(len(centre)), "match_max_hamming": int(t),
           "measured": {"clips": len(files), "voices": len({k[0] for k in keys}), "same_voice_diff_sentence_pairs": int(len(same)),
                        "different_voice_pairs": int(len(diff)), "reidentified_at_threshold": round(tpr, 4), "false_match_rate": round(fmr, 4),
                        "median_same": int(np.median(same)), "median_different": int(np.median(diff))},
           "note": "Calibrated on the live serving model; not interchangeable with fingerprint_config.json (research XLS-R-300m)."}
    json.dump(cfg, open(out, "w"))
    print(json.dumps(cfg["measured"]), "threshold", t)
    return cfg


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--calibrate":
        calibrate(sys.argv[2])
    else:
        print(fingerprint_audio(sys.argv[1]))
