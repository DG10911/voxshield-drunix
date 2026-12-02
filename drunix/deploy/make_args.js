"use strict";
// Prints the chaincode arguments for the DRUNIX test-network run: keys, signed records and real-voice fingerprints.
// Usage: node drunix/deploy/make_args.js > /tmp/vx_args.json
const crypto = require("crypto");
const { newKeys, sign } = require("../sdk/evidence");
const fx = require("../sim/fixture.json");
const k1 = newKeys(), k2 = newKeys();
const rec = { recordId: crypto.randomBytes(8).toString("hex"), audioSha256: crypto.createHash("sha256").update(fx.calls[0].file).digest("hex"), verdict: "SYNTHETIC", score: 0.91,
  detectorScores: { xlsr_head: 0.93, lfcc_cqcc: 0.82 }, reasonCodes: ["SPECTRAL_SMOOTHING", "PROSODY_FLAT"], channel: "G711", language: "hi",
  detectorId: "vx-onprem-1", modelHash: "sha256:voxshield-v3", calibrationVersion: "cal-2026-11", institution: "Org1MSP", campaign: "fake-relative-urgent-money" };
const policy = { adminMsp: "Org1MSP", memberMsps: ["Org1MSP", "Org2MSP"], regulatorMsps: ["Org3MSP"] };
console.log(JSON.stringify({ policy: JSON.stringify(policy), pub1: k1.publicKeyB64, pub2: k2.publicKeyB64, record: JSON.stringify(rec), sig: sign(rec, k1.privateKey),
  recordId: rec.recordId, fpBankA: fx.calls[0].fp, fpBankB: fx.calls[1].fp, fpOther: fx.calls[2].fp }));
