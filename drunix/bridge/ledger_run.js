"use strict";
// node drunix/bridge/ledger_run.js out.json — submit live VoxShield evidence to the real voxshield chaincode
// (in-memory ledger that enforces private-collection access like a peer). Every call: the bank first asks
// QueryThreat ("seen this voice?"), then notarises its signed verdict; confident SYNTHETIC verdicts are shared.
const fs = require("fs"), path = require("path");
const cc = new (require("../chaincode/voxshield-registry/lib/registry").VoxShieldRegistry)();
const { MockLedger } = require("../chaincode/voxshield-registry/test/mockledger");
const D = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const L = new MockLedger();
const run = async (msp, fn, ...a) => JSON.parse(await cc[fn](L.ctx(msp), ...a));
const say = (who, msg) => console.log(`${who.padEnd(10)} │ ${msg}`);
const line = () => console.log("───────────┼" + "─".repeat(84));
(async () => {
  console.log(`\nVoxShield → DRUNIX · LIVE bridge (real audio, real VoxShield verdicts, signed records, real chaincode)\n`);
  await run("NPCIMSP", "InitLedger");
  const pol = await run("NPCIMSP", "SetPolicy", JSON.stringify({ matchMaxHamming: D.matchMaxHamming }));
  say("NPCI", `Policy v${pol.version}: share SYNTHETIC ≥ ${pol.minSignalScore}; match threshold ${pol.matchMaxHamming}/256 bits (calibrated on ${D.fingerprintModel.split("/")[1]})`);
  for (const [msp, b] of Object.entries(D.banks)) await run(msp, "RegisterDetector", b.detectorId, b.publicKeyB64, b.modelHash, b.calibrationVersion);
  say("Banks", `${Object.keys(D.banks).join(", ")} register their on-prem engines (Ed25519 key + model hash ${Object.values(D.banks)[0].modelHash})`);
  line();
  const results = [];
  for (const c of D.calls) {
    const who = c.bank.replace("MSP", "").replace("Bank", "Bank ");
    say(who, `${c.file} (${c.label || "unlabelled"}) → VoxShield ${c.voxshield.label} ${c.voxshield.score} · lang ${c.voxshield.language}`);
    const q = await run(c.bank, "QueryThreat", c.fingerprint);
    if (q.seenBefore) say("DRUNIX", `MATCH · similarity ${q.matches[0].similarity} · reported by ${q.matches[0].reportedBy} · campaign "${q.matches[0].campaign}" → step-up before any transfer`);
    else say("DRUNIX", "QueryThreat: no match in the consortium registry");
    const n = await run(c.bank, "NotariseVerdict", JSON.stringify(c.record), c.signature);
    say("DRUNIX", `Notarised ${c.record.verdict} · record ${n.recordId.slice(0, 16)} · tx ${n.txId.slice(0, 12)} (signature verified, no audio, no number)`);
    let shared = null;
    try { shared = await run(c.bank, "PublishSignal", n.recordId, c.fingerprint, c.campaign || "unattributed"); say("DRUNIX", `Signal ${shared.signalId.slice(0, 16)} shared with member banks (private collection)`); }
    catch (e) { say("DRUNIX", `Not shared: ${e.message.split(":")[0]} (only confident SYNTHETIC verdicts become signals)`); }
    results.push({ file: c.file, bank: c.bank, label: c.label, verdict: c.record.verdict, score: c.record.score, matched: q.seenBefore, similarity: q.seenBefore ? q.matches[0].similarity : null, shared: !!shared });
    line();
  }
  const v = JSON.parse(await cc.VerifyRecord(L.ctx("BankBMSP"), JSON.stringify(D.calls[0].record)));
  const t = JSON.parse(await cc.VerifyRecord(L.ctx("BankBMSP"), JSON.stringify({ ...D.calls[0].record, verdict: "HUMAN" })));
  say("Audit", `Original record: ${v.reason} · edited to HUMAN: ${t.reason}`);
  try { await run("RegulatorMSP", "QueryThreat", D.calls[0].fingerprint); } catch (e) { say("Policy", "Regulator reads fingerprints → " + e.message.split(":")[0]); }
  const first = JSON.parse(await cc.GetVerdict(L.ctx(D.calls[0].bank), D.calls[0].record.recordId));
  const month = first.notarisedAt.slice(0, 7);   // the ledger's own clock (tx timestamp), not the laptop's
  say("Regulator", JSON.stringify(await run("RegulatorMSP", "RegulatorSummary", month)));
  fs.writeFileSync(process.argv[2].replace(/\.json$/, "_ledger.json"), JSON.stringify(results, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
