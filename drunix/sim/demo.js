"use strict";
// node drunix/sim/demo.js — a three-bank DRUNIX consortium story using the real chaincode on an in-memory ledger.
// Fingerprints come from real Gnani AI voices (see fixture.json); verdict scores are illustrative.
const path = require("path");
const cc = new (require("../chaincode/voxshield-registry/lib/registry").VoxShieldRegistry)();
const { MockLedger } = require("../chaincode/voxshield-registry/test/mockledger");
const { newKeys, sign } = require("../sdk/evidence");
const fx = require(path.join(__dirname, "fixture.json"));
const crypto = require("crypto");

const L = new MockLedger();
const run = async (msp, fn, ...a) => JSON.parse(await cc[fn](L.ctx(msp), ...a));
const say = (who, msg) => console.log(`${who.padEnd(10)} │ ${msg}`);
const line = () => console.log("───────────┼" + "─".repeat(78));

(async () => {
  console.log("\nVoxShield on DRUNIX · consortium simulation (synthetic scenario, real chaincode)\n");
  const pol = await run("NPCIMSP", "InitLedger");
  say("NPCI", `Consortium policy v${pol.version}: members ${pol.memberMsps.join(", ")}; regulator ${pol.regulatorMsps}; only SYNTHETIC ≥ ${pol.minSignalScore} is shared`);
  const keys = {};
  for (const bank of ["BankAMSP", "BankBMSP", "BankCMSP"]) {
    keys[bank] = newKeys();
    await run(bank, "RegisterDetector", "vx-onprem-1", keys[bank].publicKeyB64, "sha256:voxshield-v3", "cal-2026-11");
  }
  say("Banks A-C", "Each registers its on-prem VoxShield engine: signing key + model hash + calibration version");
  line();

  // 1) Bank A catches a cloned voice
  const [a, b, c] = fx.calls;
  const recA = { recordId: crypto.randomBytes(8).toString("hex"), audioSha256: crypto.createHash("sha256").update(a.file).digest("hex"), verdict: "SYNTHETIC", score: 0.91,
    detectorScores: { xlsr_head: 0.93, lfcc_cqcc: 0.82 }, reasonCodes: ["SPECTRAL_SMOOTHING", "PROSODY_FLAT"], channel: "G711", language: "hi",
    detectorId: "vx-onprem-1", modelHash: "sha256:voxshield-v3", calibrationVersion: "cal-2026-11", institution: "BankAMSP", campaign: "fake-relative-urgent-money" };
  say("Bank A", `Call in Hindi, "son needs money urgently". VoxShield on-prem verdict: SYNTHETIC (0.91)`);
  const n = await run("BankAMSP", "NotariseVerdict", JSON.stringify(recA), sign(recA, keys.BankAMSP.privateKey));
  say("DRUNIX", `Verdict notarised · record ${n.recordId} · tx ${n.txId} · hash ${n.recordHash.slice(0, 16)}… (no audio, no phone number)`);
  const s = await run("BankAMSP", "PublishSignal", n.recordId, a.fp, "fake-relative-urgent-money");
  say("DRUNIX", `Attack signal ${s.signalId} shared with member banks (voice fingerprint in a private collection)`);
  line();

  // 2) Same voice calls Bank B with a different script
  say("Bank B", `New call, different words, same cloned voice. Bank B asks the registry before acting…`);
  const qb = await run("BankBMSP", "QueryThreat", b.fp);
  say("DRUNIX", qb.seenBefore ? `MATCH · similarity ${qb.matches[0].similarity} · first seen ${qb.matches[0].firstSeen} by ${qb.matches[0].reportedBy} · campaign "${qb.matches[0].campaign}"` : "no match");
  say("Bank B", qb.seenBefore ? "→ step-up verification + agent alert before any UPI transfer. Protected by Bank A's detection." : "→ normal flow");
  line();

  // 3) Unrelated voice at Bank C
  const qc = await run("BankCMSP", "QueryThreat", c.fp);
  say("Bank C", `Tamil call, unrelated voice → registry: ${qc.seenBefore ? "match" : "no match"} (no false alarm)`);
  line();

  // 4) Guard rails
  const bad = { ...recA, recordId: "x1", callerPhone: "98xxxxxx21" };
  try { await run("BankCMSP", "NotariseVerdict", JSON.stringify(bad), sign(bad, keys.BankCMSP.privateKey)); } catch (e) { say("Policy", "Bank C tries to share a phone number → " + e.message.split(":")[0]); }
  try { await run("RegulatorMSP", "QueryThreat", a.fp); } catch (e) { say("Policy", "Regulator tries to read voice fingerprints → " + e.message.split(":")[0]); }
  const tampered = { ...recA, verdict: "HUMAN" };
  say("Audit", `Someone edits Bank A's record to HUMAN → VerifyRecord: ${JSON.parse(await cc.VerifyRecord(L.ctx("BankBMSP"), JSON.stringify(tampered))).reason}`);
  line();

  // 5) Regulator view
  const sum = await run("RegulatorMSP", "RegulatorSummary", "2026-11");
  say("Regulator", `November: ${sum.total} notarised verdict(s) · by verdict ${JSON.stringify(sum.byVerdict)} · by language ${JSON.stringify(sum.byLanguage)} · by bank ${JSON.stringify(sum.byInstitution)}`);
  console.log(`\nEvents emitted: ${L.events.map((e) => e.name).join(", ")}`);
  console.log(`Real-voice fingerprints: same voice, different sentence = ${fx.distances.A_B_same_voice} bits apart; different voice = ${fx.distances.A_C_different_voice} bits (match threshold ${pol.matchMaxHamming}).\n`);
})().catch((e) => { console.error(e); process.exit(1); });
