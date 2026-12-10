const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..", "..");

function readSource(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function createContext(globals = {}) {
  const context = vm.createContext({
    console,
    URL,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    ...globals
  });
  return context;
}

function runScript(context, relativePath) {
  vm.runInContext(readSource(relativePath), context, { filename: relativePath });
  return context;
}

function loadCore(globals = {}) {
  const context = runScript(createContext(globals), "src/core.js");
  return context.StreamCropCore;
}

function loadSites(globals = {}) {
  const context = runScript(createContext(globals), "src/core.js");
  runScript(context, "src/site-adapters.js");
  return { core: context.StreamCropCore, sites: context.StreamCropSites };
}

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

module.exports = { ROOT, readSource, createContext, runScript, loadCore, loadSites, plain };
