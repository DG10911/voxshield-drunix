"use strict";
// In-memory stand-in for a Fabric/DRUNIX peer: world state, private data collections (membership-checked like a
// real peer), composite keys, events and transaction timestamps. Lets the chaincode run end-to-end without Docker.
const crypto = require("crypto");

class MockLedger {
  constructor({ collectionMembers = { voxshieldSignals: ["BankAMSP", "BankBMSP", "BankCMSP"] } } = {}) {
    this.state = new Map(); this.pdc = new Map(); this.events = []; this.tx = 0; this.collectionMembers = collectionMembers; this.clock = Date.parse("2026-11-20T10:00:00Z");
  }
  ctx(msp) {
    const L = this, txId = crypto.randomBytes(8).toString("hex"), ts = Math.floor((this.clock += 60000) / 1000);
    L.tx++;
    const stub = {
      getState: async (k) => L.state.get(k) || Buffer.alloc(0),
      putState: async (k, v) => { L.state.set(k, Buffer.from(v)); },
      getTxID: () => txId,
      getTxTimestamp: () => ({ seconds: ts, nanos: 0 }),
      setEvent: (name, payload) => L.events.push({ name, payload: JSON.parse(payload.toString()), msp }),
      createCompositeKey: (type, attrs) => "\u0000" + type + "\u0000" + attrs.map((a) => a + "\u0000").join(""),
      splitCompositeKey: (key) => { const p = key.split("\u0000").filter((x, i, a) => i > 0 && i < a.length - 1); return { objectType: p[0], attributes: p.slice(1) }; },
      getStateByPartialCompositeKey: async (type, attrs) => {
        const prefix = stub.createCompositeKey(type, attrs);
        const rows = [...L.state.keys()].filter((k) => k.startsWith(prefix)).sort().map((k) => ({ key: k, value: L.state.get(k) }));
        let i = 0;
        return { next: async () => (i < rows.length ? { value: rows[i++], done: false } : { done: true }), close: async () => {} };
      },
      // A peer outside a collection simply has no copy of the private data.
      putPrivateData: async (c, k, v) => { if (!(L.collectionMembers[c] || []).includes(msp)) throw new Error("not a collection member"); L.pdc.set(c + "/" + k, Buffer.from(v)); },
      getPrivateData: async (c, k) => ((L.collectionMembers[c] || []).includes(msp) ? L.pdc.get(c + "/" + k) || Buffer.alloc(0) : Buffer.alloc(0)),
    };
    return { stub, clientIdentity: { getMSPID: () => msp } };
  }
}
module.exports = { MockLedger };
