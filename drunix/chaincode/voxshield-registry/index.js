"use strict";
// Chaincode entry point: Fabric / DRUNIX loads the contracts listed here.
const { VoxShieldRegistry } = require("./lib/registry");
module.exports.VoxShieldRegistry = VoxShieldRegistry;
module.exports.contracts = [VoxShieldRegistry];
