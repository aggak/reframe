const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { ROOT, readSource, loadCore } = require("./load");

const core = loadCore();

function readCatalog() {
  const source = readSource("src/core.js");
  const start = source.indexOf("const PT_BR_MESSAGES = ");
  const end = source.indexOf("\n  };\n", start);
  assert.ok(start > 0 && end > start, "PT_BR_MESSAGES not found in src/core.js");
  const literal = source.slice(start + "const PT_BR_MESSAGES = ".length, end + 4);
  return vm.runInNewContext(`(${literal})`);
}

function placeholders(text) {
  return [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort();
}

function sourceFiles(directory = path.join(ROOT, "src")) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".js") ? [path.relative(ROOT, full)] : [];
  });
}

const STRING = String.raw`"((?:[^"\\]|\\.)*)"`;
const ARGUMENT = String.raw`(?:"[^"]*"|` + "`[^`]*`" + String.raw`|[\w.]+)`;
const TEXT_PATTERNS = [
  String.raw`\bt\(\s*${STRING}`,
  String.raw`\bt\([^()"]*\?\s*${STRING}\s*:\s*${STRING}`,
  String.raw`\b(?:createButton|action|field)\(\s*${STRING}`,
  String.raw`\baddView\(\s*${ARGUMENT}\s*,\s*${STRING}`,
  String.raw`\belement\(\s*${ARGUMENT}\s*,\s*${ARGUMENT}\s*,\s*${STRING}`,
  String.raw`\b(?:failureMessage|successMessage|successText|actionLabel|cropLabel|resetLabel)\s*[:=]\s*${STRING}`,
  String.raw`\bname\s*:\s*${STRING}`,
  String.raw`\b\w*(?:Message|Hint)\s*[:=]\s*[^;"\n]*\?\s*${STRING}\s*:\s*${STRING}`,
  String.raw`\breturnToCrop\([^;"]*${STRING}`,
  String.raw`\brun\([^;]*?\?\s*${STRING}\s*:\s*${STRING}\s*\)`,
  String.raw`\?\s*${STRING}\s*:\s*pointerHint`
].map((pattern) => new RegExp(pattern, "g"));
const TABLE = /const \w+_(?:LABELS|SUMMARIES) = Object\.freeze\(\{([\s\S]*?)\}\)/g;
const TABLE_VALUE = new RegExp(String.raw`:\s*${STRING}`, "g");

function translatedLiterals(source) {
  const texts = [];
  for (const pattern of TEXT_PATTERNS) {
    for (const match of source.matchAll(pattern)) {
      for (const group of match.slice(1)) if (group) texts.push(JSON.parse(`"${group}"`));
    }
  }
  for (const [, body] of source.matchAll(TABLE)) {
    for (const [, value] of body.matchAll(TABLE_VALUE)) texts.push(JSON.parse(`"${value}"`));
  }
  return texts;
}

test("resolveUILanguage maps every Portuguese variant to pt-BR", () => {
  for (const language of ["pt", "pt-BR", "pt_BR", "pt-PT", "PT-br"]) {
    assert.equal(core.resolveUILanguage(language), "pt-BR", language);
  }
});

test("resolveUILanguage falls back to English", () => {
  for (const language of ["en", "en-US", "es", "ptx", "", undefined, null]) {
    assert.equal(core.resolveUILanguage(language), "en", String(language));
  }
});

test("createTranslator translates known messages to pt-BR", () => {
  const t = core.createTranslator("pt-BR");
  assert.equal(t("Cancel"), "Cancelar");
  assert.equal(t("Profiles for {count} channels", { count: 3 }), "Perfis de 3 canais");
});

test("createTranslator returns the English text for unknown messages and English", () => {
  assert.equal(core.createTranslator("pt-BR")("Not in the catalog"), "Not in the catalog");
  assert.equal(core.createTranslator("en")("Cancel"), "Cancel");
  assert.equal(core.createTranslator()("Profile {number}", { number: 2 }), "Profile 2");
});

test("createTranslator keeps placeholders without a replacement", () => {
  const t = core.createTranslator("en");
  assert.equal(t("{a} and {b}", { a: 1 }), "1 and {b}");
  assert.equal(t("{toString}", {}), "{toString}");
  assert.equal(t("{n}", { n: 0 }), "0");
});

test("every pt-BR translation keeps the placeholders of its English text", () => {
  for (const [english, portuguese] of Object.entries(readCatalog())) {
    assert.ok(portuguese.trim(), `empty translation for ${english}`);
    assert.deepEqual(placeholders(portuguese), placeholders(english), english);
  }
});

test("interface texts passed to the translator in src have a pt-BR translation", () => {
  const catalog = readCatalog();
  const missing = [];
  const checked = new Set();
  for (const file of sourceFiles()) {
    for (const text of translatedLiterals(readSource(file))) {
      checked.add(text);
      if (!Object.hasOwn(catalog, text)) missing.push(`${file}: ${text}`);
    }
  }
  for (const size of core.THUMBNAIL_SIZES) {
    checked.add(size);
    if (!Object.hasOwn(catalog, size)) missing.push(`thumbnail size: ${size}`);
  }
  for (const sample of ["New profile", "Could not restore the profile.", "Thumbnail B", "top left corner",
    "Medium · {corner}", "Undo", "Frame saved", "Thumbnail A saved", "Profile renamed", "Settings"]) {
    assert.ok(checked.has(sample), `the scan no longer finds ${JSON.stringify(sample)}`);
  }
  assert.deepEqual(missing, []);
});

test("both _locales catalogs have the same keys", () => {
  const en = JSON.parse(readSource("_locales/en/messages.json"));
  const ptBR = JSON.parse(readSource("_locales/pt_BR/messages.json"));
  assert.deepEqual(Object.keys(ptBR).sort(), Object.keys(en).sort());
});
