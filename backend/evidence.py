"""VoxShield evidence records for the DRUNIX registry: signed, privacy-preserving, verifiable.

For each analysed call the bank's on-prem engine produces:
  * an evidence record: SHA-256 of the audio (never the audio), verdict, scores, reason codes, channel, language,
    detector/model/calibration version, institution. Only fields the consortium policy allows.
  * an Ed25519 signature over the canonical JSON (the chaincode verifies it against the bank's registered key).
  * a voice fingerprint: a 256-bit SimHash of XLS-R layer 3-6 embeddings. It can't be turned back into audio; the
    same synthetic voice lands close even on a different sentence (measured: 62% found at ~1% false matches on
    phone audio, 540 Gnani voices). Shared only with member banks via a private data collection.

The projection is derived from SHA-256 so Python (here) and JavaScript (drunix/sdk/evidence.js) give identical bits.
"""
from __future__ import annotations

import hashlib
import json
import os
import struct
from typing import Dict, Optional

import numpy as np

ALLOWED = ["recordId", "audioSha256", "verdict", "score", "detectorScores", "reasonCodes", "channel", "language", "detectorId",
           "modelHash", "calibrationVersion", "durationSec", "createdAt", "institution", "campaign"]
FP_CONFIG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "artifacts", "fingerprint_config.json")
_PROJ: Dict[tuple, np.ndarray] = {}


def _js_number(f: float) -> str:
    """Format a float exactly like JavaScript's JSON.stringify (1.0 -> "1", 5e-05 -> "0.00005"), so a
    signature made here verifies in the chaincode. Found live: a detector score of exactly 1.0 broke it."""
    if f != f or f in (float("inf"), float("-inf")):
        return "null"
    if f.is_integer() and abs(f) < 1e21:
        return str(int(f))
    r = repr(f)
    if 1e-6 <= abs(f) < 1e21:                       # JS: plain decimal in this range
        return np.format_float_positional(f, trim="-") if "e" in r else r
    m, _, e = r.partition("e")                       # JS: exponent like 1e-7 / 1e+21
    if not e:
        m, e = np.format_float_scientific(f, trim="-").split("e")
    m = m.rstrip("0").rstrip(".") if "." in m else m
    return f"{m}e{'+' if int(e) > 0 else '-'}{abs(int(e))}"


def canonical(v) -> str:
    """Sorted-key JSON, byte-identical to canonical() in the chaincode."""
    if isinstance(v, bool) or v is None:
        return json.dumps(v)
    if isinstance(v, float):
        return _js_number(v)
    if isinstance(v, list):
        return "[" + ",".join(canonical(x) for x in v) + "]"
    if isinstance(v, dict):
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + canonical(v[k]) for k in sorted(v)) + "}"
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def projection(dim: int, seed: str = "drunix-voxshield-v1") -> np.ndarray:
    key = (dim, seed)
    if key not in _PROJ:
        m = np.empty((256, dim), dtype=np.float32)
        for b in range(256):
            for j in range(dim):
                m[b, j] = struct.unpack(">I", hashlib.sha256(f"{seed}:{b}:{j}".encode()).digest()[:4])[0] / 0xFFFFFFFF * 2 - 1
        _PROJ[key] = m
    return _PROJ[key]


def fingerprint(vec: np.ndarray, centre: Optional[np.ndarray] = None, seed: str = "drunix-voxshield-v1") -> str:
    v = np.asarray(vec, dtype=np.float64)
    if centre is not None:
        v = v - centre
    bits = (projection(len(v), seed).astype(np.float64) @ v) > 0
    out = bytearray(32)
    for i, on in enumerate(bits):
        if on:
            out[i >> 3] |= 1 << (7 - (i & 7))
    return out.hex()


def fingerprint_from_layers(hidden_means: np.ndarray, cfg: Optional[dict] = None) -> str:
    """hidden_means: [25, 1024] per-layer mean XLS-R activations (as produced by ssl_embed.py)."""
    cfg = cfg or json.load(open(FP_CONFIG))
    v = np.asarray(hidden_means, dtype=np.float32)[cfg["layers"]].mean(0)
    return fingerprint(v, np.asarray(cfg["centre"], dtype=np.float64), cfg["seed"])


def build_record(audio: bytes, result: dict, *, institution: str, detector_id: str, model_hash: str, calibration_version: str,
                 language: Optional[str] = None, channel: Optional[str] = None, created_at: Optional[str] = None) -> dict:
    """Map a VoxShield analyze()/voxscore result to a ledger-safe evidence record (whitelisted fields only)."""
    verdict = {"AI": "SYNTHETIC", "HYBRID": "HYBRID", "HUMAN": "HUMAN", "REPLAY": "REPLAY"}.get(str(result.get("verdict")), "ABSTAIN")
    per = {k: round(float(v), 4) for k, v in (result.get("per_model") or {}).items() if isinstance(v, (int, float))}
    rec = {
        "audioSha256": hashlib.sha256(audio).hexdigest(),
        "verdict": verdict,
        "score": round(float(result.get("score") or 0.0), 4),
        "detectorScores": per,
        "reasonCodes": [str(r.get("code", r)) if isinstance(r, dict) else str(r) for r in (result.get("reasons") or [])][:12],
        "channel": channel or (result.get("profile") or {}).get("channel") or "unknown",
        "language": language or result.get("language") or "unknown",
        "detectorId": detector_id, "modelHash": model_hash, "calibrationVersion": calibration_version,
        "institution": institution,
    }
    if created_at:
        rec["createdAt"] = created_at
    rec["recordId"] = hashlib.sha256(canonical(rec).encode()).hexdigest()[:32]
    assert set(rec) <= set(ALLOWED), set(rec) - set(ALLOWED)
    return rec


def new_keys():
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives import serialization
    import base64
    sk = Ed25519PrivateKey.generate()
    pub = sk.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    return sk, base64.b64encode(pub).decode()


def sign(record: dict, private_key) -> str:
    import base64
    return base64.b64encode(private_key.sign(canonical(record).encode())).decode()


def export_fingerprint_config(emb_npz: str, layers=(3, 4, 5, 6), cond="phone", seed="drunix-voxshield-v1"):
    """Shared consortium config: which layers, the centring vector (mean embedding) and the projection seed."""
    z = np.load(emb_npz, allow_pickle=True)
    centre = z[cond][:, list(layers), :].astype(np.float32).mean(1).mean(0)
    os.makedirs(os.path.dirname(FP_CONFIG), exist_ok=True)
    json.dump({"layers": list(layers), "seed": seed, "centre": [round(float(x), 6) for x in centre], "dim": int(centre.shape[0]),
               "match_max_hamming": 80, "note": "Measured on 540 Gnani voices, phone audio: 62% same-voice re-use found at ~1% false matches."},
              open(FP_CONFIG, "w"))
    return FP_CONFIG


if __name__ == "__main__":
    import sys
    if len(sys.argv) > 2 and sys.argv[1] == "--export-config":
        print("wrote", export_fingerprint_config(sys.argv[2]))
