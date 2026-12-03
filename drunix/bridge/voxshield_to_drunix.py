"""Bank-side DRUNIX gateway: real audio -> VoxShield verdict -> signed evidence record + live voice fingerprint.

  python drunix/bridge/voxshield_to_drunix.py scenario.json out.json [--api http://127.0.0.1:8000]

scenario.json: {"calls": [{"bank": "BankAMSP", "file": "a.wav", "campaign": "fake-relative", "label": "..."}]}
Writes out.json for drunix/bridge/ledger_run.js, which submits everything to the real chaincode.
Private keys never leave this process; only public keys and signatures are written.
"""
import argparse, datetime as dt, hashlib, json, os, subprocess, sys, time
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "backend"))
import evidence  # noqa: E402
import live_fingerprint as lf  # noqa: E402

VERDICT = {"HIGH": "SYNTHETIC", "LOW": "HUMAN", "MEDIUM": "ABSTAIN"}
DETECTOR_ID = "vx-onprem-1"


def analyze(api, path):
    out = subprocess.run(["curl", "-s", "-m", "240", "-F", f"file=@{path}", f"{api}/api/analyze"], capture_output=True, text=True).stdout
    return json.loads(out)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("scenario"); ap.add_argument("out"); ap.add_argument("--api", default="http://127.0.0.1:8000")
    a = ap.parse_args()
    sc = json.load(open(a.scenario)); cfg = json.load(open(lf.CFG))
    model_hash = "sha256:" + hashlib.sha256(json.dumps({"fusion": "core3", "detectors": ["xlsr", "distilhubert", "lfcc_cqcc"], "fp": cfg["seed"]}).encode()).hexdigest()[:16]
    cal = "cal-" + dt.date.today().isoformat()
    keys, banks, calls = {}, {}, []
    for c in sc["calls"]:
        if c["bank"] not in keys:
            sk, pub = evidence.new_keys(); keys[c["bank"]] = sk
            banks[c["bank"]] = {"publicKeyB64": pub, "detectorId": DETECTOR_ID, "modelHash": model_hash, "calibrationVersion": cal}
        t0 = time.time()
        r = analyze(a.api, c["file"])
        verdict = VERDICT.get(r.get("label"), "ABSTAIN")
        fp = lf.fingerprint_audio(c["file"], cfg=cfg)
        raw = open(c["file"], "rb").read()
        rec = evidence.build_record(raw, {"verdict": {"SYNTHETIC": "AI", "HUMAN": "HUMAN"}.get(verdict, "ABSTAIN"), "score": r.get("score"),
                                           "per_model": r.get("per_model"), "reasons": list((r.get("reasons") or {}).keys())},
                                    institution=c["bank"], detector_id=DETECTOR_ID, model_hash=model_hash, calibration_version=cal,
                                    language=r.get("language") or "unknown", channel=("narrowband" if (r.get("features") or {}).get("narrowband") else "wideband"),
                                    created_at=dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"))
        sig = evidence.sign(rec, keys[c["bank"]])
        calls.append({"bank": c["bank"], "file": os.path.basename(c["file"]), "label": c.get("label"), "campaign": c.get("campaign"),
                      "voxshield": {"label": r.get("label"), "score": r.get("score"), "language": r.get("language"), "per_model": r.get("per_model")},
                      "record": rec, "signature": sig, "fingerprint": fp, "seconds": round(time.time() - t0, 2)})
        print(f"{c['bank']:9s} {os.path.basename(c['file']):34s} VoxShield {r.get('label')} {r.get('score')} lang={r.get('language')} fp={fp[:12]}… ({time.time()-t0:.1f}s)", flush=True)
    json.dump({"generated": dt.datetime.now().isoformat(timespec="seconds"), "matchMaxHamming": cfg["match_max_hamming"],
               "fingerprintModel": cfg["model"], "banks": banks, "calls": calls}, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    main()
