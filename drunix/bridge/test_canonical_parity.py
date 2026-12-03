"""Regression: Python canonical() must equal the chaincode's JS canonical() byte-for-byte (signatures depend on it)."""
import json, os, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(HERE, "..", "..", "backend"))
import evidence
cases = [{"a": 1.0, "b": 0.0, "c": 0.36, "d": 5e-05, "e": 0.0001, "f": -2.5, "g": 123456789.0, "h": 1e-07, "i": True, "j": None,
          "k": [1.0, 0.25, "x"], "l": {"z": 1, "y": "ünïcode ✓"}, "m": 0.1 + 0.2, "n": 1e20, "o": 1e21, "p": 3.5e-9, "q": 0.000001}]
js = os.path.join(HERE, "..", "chaincode", "voxshield-registry", "lib", "registry.js")
for c in cases:
    py = evidence.canonical(c)
    node = subprocess.run(["node", "-e", f"const {{canonical}}=require({json.dumps(js)});process.stdout.write(canonical(JSON.parse(process.argv[1])))", json.dumps(c)],
                          capture_output=True, text=True).stdout
    assert py == node, f"\nPY  {py}\nJS  {node}"
print("canonical parity OK:", py)
