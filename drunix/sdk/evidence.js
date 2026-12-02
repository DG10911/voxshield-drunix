"use strict";
// Bank-side helpers (same logic as backend/evidence.py): sign VoxShield evidence records and make voice fingerprints.
const crypto = require("crypto");
const { canonical } = require("../chaincode/voxshield-registry/lib/registry");

function newKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return { publicKeyB64: publicKey.export({ format: "der", type: "spki" }).toString("base64"), privateKey };
}
const sign = (record, privateKey) => crypto.sign(null, Buffer.from(canonical(record)), privateKey).toString("base64");

// 256-bit SimHash of a voice embedding. The projection seed is shared by consortium members so fingerprints are
// comparable; the hash can't be turned back into audio, and near-identical voices land a few bits apart.
function fingerprint(vec, seed = "drunix-voxshield-v1") {
  const out = Buffer.alloc(32);
  for (let bit = 0; bit < 256; bit++) {
    let dot = 0;
    for (let j = 0; j < vec.length; j++) {
      const h = crypto.createHash("sha256").update(`${seed}:${bit}:${j}`).digest();
      dot += vec[j] * ((h.readUInt32BE(0) / 0xffffffff) * 2 - 1);
    }
    if (dot > 0) out[bit >> 3] |= 1 << (7 - (bit & 7));
  }
  return out.toString("hex");
}
module.exports = { newKeys, sign, fingerprint };
