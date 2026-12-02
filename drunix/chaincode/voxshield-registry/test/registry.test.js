"use strict";
// node --test test/   — consortium scenarios against the real chaincode on an in-memory ledger.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { VoxShieldRegistry } = require("../lib/registry");
const { MockLedger } = require("./mockledger");
const { newKeys, sign, fingerprint } = require("../../../sdk/evidence");

const cc = new VoxShieldRegistry();
const L = new MockLedger();
const call = (msp, fn, ...args) => cc[fn](L.ctx(msp), ...args).then((r) => (typeof r === "string" ? JSON.parse(r) : r));
const keysA = newKeys(), keysB = newKeys();
const rng = (seed) => { let x = seed; return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1; };
const voice = (seed, n = 64) => { const r = rng(seed); return Array.from({ length: n }, r); };
const jitter = (v, amt, seed) => { const r = rng(seed); return v.map((x) => x + amt * r()); };
const rec = (over = {}) => ({ recordId: crypto.randomBytes(8).toString("hex"), audioSha256: crypto.createHash("sha256").update(crypto.randomBytes(16)).digest("hex"),
  verdict: "SYNTHETIC", score: 0.91, detectorScores: { xlsr: 0.93, lfcc: 0.81 }, reasonCodes: ["SPECTRAL_SMOOTHING", "PROSODY_FLAT"], channel: "G711", language: "hi",
  detectorId: "vx-onprem-1", modelHash: "sha256:model-v3", calibrationVersion: "cal-2026-11", durationSec: 12.4, createdAt: "2026-11-20T10:00:00Z", institution: "BankAMSP", ...over });

test("setup: policy and detectors", async () => {
  const p = await call("NPCIMSP", "InitLedger");
  assert.ok(p.memberMsps.includes("BankAMSP"));
  await call("BankAMSP", "RegisterDetector", "vx-onprem-1", keysA.publicKeyB64, "sha256:model-v3", "cal-2026-11");
  await call("BankBMSP", "RegisterDetector", "vx-onprem-1", keysB.publicKeyB64, "sha256:model-v3", "cal-2026-11");
  await assert.rejects(call("RandomCoMSP", "RegisterDetector", "x", keysA.publicKeyB64, "m", "c"), /ACCESS_DENIED/);
});

let notarised, cloneVoice;
test("Bank A notarises a signed SYNTHETIC verdict; anyone can verify it untampered", async () => {
  notarised = rec();
  const r = await call("BankAMSP", "NotariseVerdict", JSON.stringify(notarised), sign(notarised, keysA.privateKey));
  assert.equal(r.recordId, notarised.recordId);
  assert.equal((await call("BankBMSP", "VerifyRecord", JSON.stringify(notarised))).valid, true);
  assert.equal((await call("BankBMSP", "VerifyRecord", JSON.stringify({ ...notarised, verdict: "HUMAN" }))).valid, false);
  await assert.rejects(call("BankAMSP", "NotariseVerdict", JSON.stringify(notarised), sign(notarised, keysA.privateKey)), /DUPLICATE/);
});

test("forged or mismatched evidence is rejected", async () => {
  const r1 = rec();
  await assert.rejects(call("BankAMSP", "NotariseVerdict", JSON.stringify(r1), sign(r1, keysB.privateKey)), /INVALID_SIGNATURE/);
  const r2 = rec({ institution: "BankBMSP" });
  await assert.rejects(call("BankAMSP", "NotariseVerdict", JSON.stringify(r2), sign(r2, keysA.privateKey)), /institution must match/);
  const r3 = rec({ modelHash: "sha256:unregistered" });
  await assert.rejects(call("BankAMSP", "NotariseVerdict", JSON.stringify(r3), sign(r3, keysA.privateKey)), /does not match the registered detector/);
});

test("consent policy blocks over-sharing (DPDP data minimisation)", async () => {
  for (const extra of [{ callerPhone: "98xxxxxx21" }, { transcript: "please share otp" }, { audioBase64: "UklGR..." }]) {
    const r = rec(extra);
    await assert.rejects(call("BankAMSP", "NotariseVerdict", JSON.stringify(r), sign(r, keysA.privateKey)), /POLICY_REJECTED/);
  }
  const r = rec({ audioSha256: "not-a-hash" });
  await assert.rejects(call("BankAMSP", "NotariseVerdict", JSON.stringify(r), sign(r, keysA.privateKey)), /SHA-256/);
  await assert.rejects(call("BankAMSP", "SetPolicy", JSON.stringify({ minSignalScore: 0 })), /only the consortium admin/);
  await assert.rejects(call("NPCIMSP", "SetPolicy", JSON.stringify({ allowedFields: ["recordId", "transcript"] })), /may not allow raw audio or personal data/);
});

test("a clone caught at Bank A protects Bank B (same voice, different call)", async () => {
  cloneVoice = voice(42);
  const s = await call("BankAMSP", "PublishSignal", notarised.recordId, fingerprint(cloneVoice), "fake-cbi-digital-arrest");
  assert.ok(s.signalId);
  // Bank B gets a call in the same cloned voice: a different recording, so the embedding differs slightly.
  const q = await call("BankBMSP", "QueryThreat", fingerprint(jitter(cloneVoice, 0.15, 7)));
  assert.equal(q.seenBefore, true);
  assert.equal(q.matches[0].reportedBy, "another member bank");
  assert.equal(q.matches[0].campaign, "fake-cbi-digital-arrest");
  assert.ok(q.matches[0].similarity > 0.8, "similarity " + q.matches[0].similarity);
  const other = await call("BankBMSP", "QueryThreat", fingerprint(voice(999)));
  assert.equal(other.seenBefore, false, "an unrelated voice must not match");
});

test("only confident SYNTHETIC verdicts become shared signals", async () => {
  const h = rec({ verdict: "HUMAN", score: 0.08 });
  await call("BankAMSP", "NotariseVerdict", JSON.stringify(h), sign(h, keysA.privateKey));
  await assert.rejects(call("BankAMSP", "PublishSignal", h.recordId, fingerprint(voice(5)), ""), /only confident SYNTHETIC/);
  await assert.rejects(call("BankBMSP", "PublishSignal", notarised.recordId, fingerprint(voice(5)), ""), /only the detecting bank/);
});

test("regulator sees aggregates only, never fingerprints", async () => {
  await assert.rejects(call("RegulatorMSP", "QueryThreat", fingerprint(cloneVoice)), /ACCESS_DENIED/);
  const sum = await call("RegulatorMSP", "RegulatorSummary", "2026-11");
  assert.equal(sum.total, 2);
  assert.equal(sum.byVerdict.SYNTHETIC, 1);
  assert.equal(sum.byLanguage.hi, 2);
  await assert.rejects(call("BankAMSP", "RegulatorSummary", "2026-11"), /regulator or admin only/);
  assert.ok(L.events.some((e) => e.name === "SignalPublished"));
});
