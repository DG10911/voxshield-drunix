"use strict";
/*
 * VoxShield on DRUNIX — verifiable voice-deepfake evidence and fraud-signal registry.
 *
 * What goes on the ledger is decided here, not by each bank:
 *  - NotariseVerdict: a signed VoxShield evidence record (audio SHA-256, verdict, scores, model version). Never audio,
 *    never phone numbers or names: ConsentPolicy rejects any field that isn't on the whitelist.
 *  - PublishSignal: for confirmed SYNTHETIC verdicts, a privacy-preserving voice fingerprint (a 256-bit locality-
 *    sensitive hash, not an embedding). The full fingerprint lives in a private data collection that only member
 *    banks can read; the public ledger holds only band-index keys used to find candidates.
 *  - QueryThreat: "have we seen this voice before?" at call time, for members.
 *  - RegulatorSummary: aggregate counts only, for the regulator / CERT-In observer.
 *  - RegisterDetector: each bank's signing key and model/calibration version, so every verdict is traceable.
 *
 * Standard Fabric contract API, so it runs on DRUNIX (a Fabric fork) or any Fabric 2.5 network.
 */
const crypto = require("crypto");
const { Contract } = require("fabric-contract-api");

const COLLECTION = "voxshieldSignals"; // private data collection: member banks only (see collections_config.json)
// 256-bit fingerprint = 32 index chunks of 8 bits. Measured on 540 Gnani AI voices (phone audio): finds 62% of re-uses of
// the same voice saying a different sentence at ~1% false matches, while scanning ~16% of the registry per lookup.
const BANDS = 32, BAND_HEX = 2;

const DEFAULT_POLICY = {
  version: 1,
  adminMsp: "NPCIMSP",
  regulatorMsps: ["RegulatorMSP"],
  memberMsps: ["BankAMSP", "BankBMSP", "BankCMSP"],
  verdicts: ["SYNTHETIC", "HUMAN", "ABSTAIN", "REPLAY", "HYBRID"],
  signalVerdicts: ["SYNTHETIC"], // only confirmed synthetic voices become shared signals
  minSignalScore: 0.7,
  matchMaxHamming: 80, // of 256 bits; ~1% false matches between different voices (measured)
  allowedFields: ["recordId", "audioSha256", "verdict", "score", "detectorScores", "reasonCodes", "channel", "language",
    "detectorId", "modelHash", "calibrationVersion", "durationSec", "createdAt", "institution", "campaign"],
  maxReasonCodes: 12,
  retentionDays: 365,
};
const FORBIDDEN_HINTS = /audio(?!Sha256)|wav|pcm|phone|msisdn|mobile|name|account|aadhaar|pan\b|upi|email|address|transcript/i;

// Deterministic JSON (sorted keys) so the bank and the chaincode sign/verify the same bytes.
function canonical(v) {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
  return JSON.stringify(v);
}
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const hamming = (a, b) => {
  let d = 0;
  for (let i = 0; i < a.length; i += 2) { let x = parseInt(a.substr(i, 2), 16) ^ parseInt(b.substr(i, 2), 16); while (x) { d += x & 1; x >>= 1; } }
  return d;
};
const bands = (fp) => Array.from({ length: BANDS }, (_, i) => fp.substr(i * BAND_HEX, BAND_HEX));

function verifySig(publicKeyB64, payload, sigB64) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKeyB64, "base64"), format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(payload), key, Buffer.from(sigB64, "base64"));
  } catch { return false; }
}

class VoxShieldRegistry extends Contract {
  constructor() { super("VoxShieldRegistry"); }

  // ------------------------------------------------------------- helpers
  async _get(ctx, key) { const b = await ctx.stub.getState(key); return b && b.length ? JSON.parse(b.toString()) : null; }
  async _put(ctx, key, obj) { await ctx.stub.putState(key, Buffer.from(JSON.stringify(obj))); }
  _msp(ctx) { return ctx.clientIdentity.getMSPID(); }
  _now(ctx) { const t = ctx.stub.getTxTimestamp(); return new Date(Number(t.seconds.low ?? t.seconds) * 1000).toISOString(); }
  async _policy(ctx) { return (await this._get(ctx, "POLICY")) || DEFAULT_POLICY; }
  _requireMember(policy, msp) { if (!policy.memberMsps.includes(msp)) throw new Error(`ACCESS_DENIED: ${msp} is not a consortium member bank`); }

  // ------------------------------------------------------------- policy (NPCI / consortium admin)
  // Optional policyJson sets the real network's MSP IDs, e.g. on the DRUNIX test network:
  // {"adminMsp":"Org1MSP","memberMsps":["Org1MSP","Org2MSP"],"regulatorMsps":["Org2MSP"]}
  async InitLedger(ctx, policyJson) {
    if (await this._get(ctx, "POLICY")) return JSON.stringify(await this._policy(ctx));
    const p = { ...DEFAULT_POLICY, ...(policyJson ? JSON.parse(policyJson) : {}), version: 1 };
    if (p.allowedFields.some((f) => FORBIDDEN_HINTS.test(f) && f !== "audioSha256")) throw new Error("POLICY_REJECTED: policy may not allow raw audio or personal data fields");
    await this._put(ctx, "POLICY", p);
    return JSON.stringify(p);
  }

  async SetPolicy(ctx, policyJson) {
    const cur = await this._policy(ctx);
    if (this._msp(ctx) !== cur.adminMsp) throw new Error("ACCESS_DENIED: only the consortium admin can change policy");
    const p = { ...cur, ...JSON.parse(policyJson), version: cur.version + 1 };
    if (p.allowedFields.some((f) => FORBIDDEN_HINTS.test(f) && f !== "audioSha256")) throw new Error("POLICY_REJECTED: policy may not allow raw audio or personal data fields");
    await this._put(ctx, "POLICY", p);
    ctx.stub.setEvent("PolicyChanged", Buffer.from(JSON.stringify({ version: p.version })));
    return JSON.stringify(p);
  }

  async GetPolicy(ctx) { return JSON.stringify(await this._policy(ctx)); }

  // ------------------------------------------------------------- detectors (each bank's engine)
  async RegisterDetector(ctx, detectorId, publicKeyB64, modelHash, calibrationVersion) {
    const policy = await this._policy(ctx), msp = this._msp(ctx);
    this._requireMember(policy, msp);
    const key = `DET~${msp}~${detectorId}`;
    const prev = await this._get(ctx, key);
    const det = { detectorId, institution: msp, publicKey: publicKeyB64, modelHash, calibrationVersion, registeredAt: this._now(ctx), versions: [...(prev?.versions || []), { modelHash, calibrationVersion, at: this._now(ctx) }] };
    await this._put(ctx, key, det);
    return JSON.stringify({ detectorId, institution: msp, modelHash, calibrationVersion });
  }

  // ------------------------------------------------------------- notarise a signed verdict
  async NotariseVerdict(ctx, recordJson, signatureB64) {
    const policy = await this._policy(ctx), msp = this._msp(ctx);
    this._requireMember(policy, msp);
    const rec = JSON.parse(recordJson);
    // ConsentPolicy: data minimisation is enforced here, so no member can over-share.
    const extra = Object.keys(rec).filter((k) => !policy.allowedFields.includes(k));
    if (extra.length) throw new Error("POLICY_REJECTED: fields not allowed on the ledger: " + extra.join(", "));
    if (!/^[0-9a-f]{64}$/.test(rec.audioSha256 || "")) throw new Error("POLICY_REJECTED: audioSha256 must be a SHA-256 hex digest (never audio)");
    if (!policy.verdicts.includes(rec.verdict)) throw new Error("INVALID: unknown verdict " + rec.verdict);
    if ((rec.reasonCodes || []).length > policy.maxReasonCodes) throw new Error("POLICY_REJECTED: too many reason codes");
    if (rec.institution !== msp) throw new Error("INVALID: record institution must match the submitting organisation");
    const det = await this._get(ctx, `DET~${msp}~${rec.detectorId}`);
    if (!det) throw new Error("INVALID: detector not registered: " + rec.detectorId);
    if (det.modelHash !== rec.modelHash || det.calibrationVersion !== rec.calibrationVersion) throw new Error("INVALID: verdict model/calibration version does not match the registered detector");
    if (!verifySig(det.publicKey, canonical(rec), signatureB64)) throw new Error("INVALID_SIGNATURE: evidence record was not signed by the registered detector key");
    const recordId = rec.recordId || sha256(canonical(rec)).slice(0, 32);
    const key = `VER~${recordId}`;
    if (await this._get(ctx, key)) throw new Error("DUPLICATE: record already notarised: " + recordId);
    const entry = { ...rec, recordId, signature: signatureB64, notarisedAt: this._now(ctx), txId: ctx.stub.getTxID(), recordHash: sha256(canonical(rec)) };
    await this._put(ctx, key, entry);
    await this._bump(ctx, rec);
    ctx.stub.setEvent("VerdictNotarised", Buffer.from(JSON.stringify({ recordId, verdict: rec.verdict, institution: msp })));
    return JSON.stringify({ recordId, txId: entry.txId, recordHash: entry.recordHash });
  }

  async _bump(ctx, rec) { // aggregate counters the regulator can read (no record-level detail)
    const k = "AGG~" + new Date(this._now(ctx)).toISOString().slice(0, 7);
    const a = (await this._get(ctx, k)) || { month: k.slice(4), total: 0, byVerdict: {}, byLanguage: {}, byChannel: {}, byInstitution: {} };
    a.total++;
    for (const [f, v] of [["byVerdict", rec.verdict], ["byLanguage", rec.language || "unknown"], ["byChannel", rec.channel || "unknown"], ["byInstitution", rec.institution]]) a[f][v] = (a[f][v] || 0) + 1;
    await this._put(ctx, k, a);
  }

  async GetVerdict(ctx, recordId) {
    const policy = await this._policy(ctx), msp = this._msp(ctx);
    const v = await this._get(ctx, `VER~${recordId}`);
    if (!v) throw new Error("NOT_FOUND: " + recordId);
    if (!policy.memberMsps.includes(msp) && !policy.regulatorMsps.includes(msp)) throw new Error("ACCESS_DENIED");
    return JSON.stringify(v);
  }

  // Anyone holding a record can check it is untampered and was notarised.
  async VerifyRecord(ctx, recordJson) {
    const rec = JSON.parse(recordJson);
    const v = await this._get(ctx, `VER~${rec.recordId}`);
    if (!v) return JSON.stringify({ valid: false, reason: "not notarised" });
    const ok = v.recordHash === sha256(canonical(rec));
    return JSON.stringify({ valid: ok, reason: ok ? "matches ledger" : "record differs from the notarised version", notarisedAt: v.notarisedAt, txId: v.txId });
  }

  // ------------------------------------------------------------- consortium attack signals
  async PublishSignal(ctx, recordId, fingerprintHex, campaign) {
    const policy = await this._policy(ctx), msp = this._msp(ctx);
    this._requireMember(policy, msp);
    const v = await this._get(ctx, `VER~${recordId}`);
    if (!v) throw new Error("NOT_FOUND: notarise the verdict before publishing a signal");
    if (v.institution !== msp) throw new Error("ACCESS_DENIED: only the detecting bank can publish its signal");
    if (!policy.signalVerdicts.includes(v.verdict) || (v.score ?? 0) < policy.minSignalScore) throw new Error("POLICY_REJECTED: only confident SYNTHETIC verdicts can be shared as signals");
    if (!/^[0-9a-f]{64}$/.test(fingerprintHex)) throw new Error("INVALID: fingerprint must be 256-bit hex (a locality-sensitive hash, never an embedding or audio)");
    const signalId = sha256(recordId + fingerprintHex).slice(0, 24);
    await ctx.stub.putPrivateData(COLLECTION, `SIG~${signalId}`, Buffer.from(JSON.stringify({ signalId, recordId, fingerprint: fingerprintHex, institution: msp, language: v.language, channel: v.channel, campaign: campaign || null, publishedAt: this._now(ctx) })));
    for (const [i, b] of bands(fingerprintHex).entries()) await ctx.stub.putState(ctx.stub.createCompositeKey("band", [String(i), b, signalId]), Buffer.from("1"));
    ctx.stub.setEvent("SignalPublished", Buffer.from(JSON.stringify({ signalId, language: v.language, campaign: campaign || null })));
    return JSON.stringify({ signalId });
  }

  // "Have we seen this voice before?" — members only; returns matches without revealing other banks' fingerprints.
  async QueryThreat(ctx, fingerprintHex) {
    const policy = await this._policy(ctx), msp = this._msp(ctx);
    this._requireMember(policy, msp);
    if (!/^[0-9a-f]{64}$/.test(fingerprintHex)) throw new Error("INVALID: fingerprint must be 256-bit hex");
    const cand = new Set();
    for (const [i, b] of bands(fingerprintHex).entries()) {
      const it = await ctx.stub.getStateByPartialCompositeKey("band", [String(i), b]);
      for (let r = await it.next(); !r.done; r = await it.next()) cand.add(ctx.stub.splitCompositeKey(r.value.key).attributes[2]);
      await it.close();
    }
    const matches = [];
    for (const id of cand) {
      const raw = await ctx.stub.getPrivateData(COLLECTION, `SIG~${id}`);
      if (!raw || !raw.length) continue;
      const s = JSON.parse(raw.toString()), d = hamming(s.fingerprint, fingerprintHex);
      if (d <= policy.matchMaxHamming) matches.push({ signalId: s.signalId, similarity: +(1 - d / 256).toFixed(3), firstSeen: s.publishedAt, language: s.language, channel: s.channel, campaign: s.campaign, reportedBy: s.institution === msp ? "you" : "another member bank" });
    }
    matches.sort((a, b) => b.similarity - a.similarity);
    return JSON.stringify({ seenBefore: matches.length > 0, matches: matches.slice(0, 5), advice: matches.length ? "Step-up verification: this voice matches a confirmed synthetic-voice attack." : "No match in the consortium registry." });
  }

  // ------------------------------------------------------------- regulator / CERT-In observer
  async RegulatorSummary(ctx, month) {
    const policy = await this._policy(ctx), msp = this._msp(ctx);
    if (!policy.regulatorMsps.includes(msp) && msp !== policy.adminMsp) throw new Error("ACCESS_DENIED: regulator or admin only");
    return JSON.stringify((await this._get(ctx, "AGG~" + month)) || { month, total: 0 });
  }
}

module.exports = { VoxShieldRegistry, canonical, DEFAULT_POLICY, COLLECTION, hamming };
