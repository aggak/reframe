const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore, plain } = require("./load");

const core = loadCore();

test("the core API is frozen", () => {
  assert.equal(Object.isFrozen(core), true);
  assert.equal(Object.isFrozen(core.THUMBNAIL_CORNERS), true);
});

test("loading core.js twice keeps the first instance", () => {
  const { createContext, runScript } = require("./load");
  const context = runScript(createContext(), "src/core.js");
  const first = context.StreamCropCore;
  runScript(context, "src/core.js");
  assert.equal(context.StreamCropCore, first);
});

test("stringifyCanonicalStorageValue ignores key order but keeps array order", () => {
  const a = core.stringifyCanonicalStorageValue({ b: 1, a: { d: [2, 1], c: null } });
  const b = core.stringifyCanonicalStorageValue({ a: { c: null, d: [2, 1] }, b: 1 });
  assert.equal(a, b);
  assert.equal(a, '{"a":{"c":null,"d":[2,1]},"b":1}');
  assert.notEqual(core.stringifyCanonicalStorageValue([1, 2]), core.stringifyCanonicalStorageValue([2, 1]));
});

test("getOwnedStorageKeys returns only keys that belong to the extension", () => {
  const storage = {
    [`${core.PROFILE_KEY_PREFIX}streamer`]: {},
    [core.VIEW_HINT_SEEN_KEY]: true,
    [core.ONBOARDING_COMPLETE_KEY]: true,
    [core.CHANNEL_POINTS_AUTO_CLAIM_KEY]: true,
    [`${core.CHANNEL_POINTS_KEY_PREFIX}streamer`]: 1,
    [`${core.LEGACY_PROFILE_KEY_PREFIX}streamer`]: {},
    [core.LEGACY_CHANNEL_POINTS_AUTO_CLAIM_KEY]: true,
    other_extension_key: 1,
    __stream_crop_bonus_attempts: {}
  };
  assert.deepEqual(plain(core.getOwnedStorageKeys(storage)).sort(), Object.keys(storage).slice(0, 7).sort());
  assert.deepEqual(plain(core.getOwnedStorageKeys()), []);
});

test("isRuntimeMessage accepts only plain objects with the given type", () => {
  assert.equal(core.isRuntimeMessage({ type: "open-crop" }, "open-crop"), true);
  assert.equal(core.isRuntimeMessage({ type: "open-crop" }, "select-profile"), false);
  assert.equal(core.isRuntimeMessage(null, "open-crop"), false);
  assert.equal(core.isRuntimeMessage("open-crop", "open-crop"), false);
  const array = [];
  array.type = "open-crop";
  assert.equal(core.isRuntimeMessage(array, "open-crop"), false);
});

test("createEventScope removes every listener it added", () => {
  const added = [];
  const target = {
    addEventListener: (...args) => added.push(args),
    removeEventListener: (...args) => {
      const index = added.findIndex((entry) => entry.length === args.length
        && entry.every((value, i) => value === args[i]));
      if (index === -1) throw new Error(`removeEventListener(${args[0]}) did not match an added listener`);
      added.splice(index, 1);
    }
  };
  const scope = core.createEventScope();
  const listener = () => {};
  const other = () => {};
  scope.listen(target, "click", listener);
  scope.listen(target, "keydown", other, true);
  scope.listen(null, "click", listener);
  assert.equal(added.length, 2);
  scope.clear();
  assert.equal(added.length, 0);
  scope.clear();
});
