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
  assert.equal(core.VIEW_HINT_SEEN_KEY, undefined);
  assert.equal(core.ONBOARDING_COMPLETE_KEY, undefined);
  const storage = {
    [`${core.PROFILE_KEY_PREFIX}streamer`]: {},
    [`${core.LEGACY_PROFILE_KEY_PREFIX}streamer`]: {},
    [`${core.LEGACY_KEY_PREFIX}old_setting`]: true,
    __stream_crop_channel_points_auto_claim: true,
    "__stream_crop_channel_points:streamer": 1,
    __stream_crop_view_hint_seen: true,
    __stream_crop_onboarding_complete: true,
    other_extension_key: 1,
    __stream_crop_other: {}
  };
  assert.deepEqual(plain(core.getOwnedStorageKeys(storage)).sort(), Object.keys(storage).slice(0, 5).sort());
  assert.deepEqual(plain(core.getOwnedStorageKeys()), []);
});

test("onInstalled migrates legacy profiles and deletes retired keys", async () => {
  const { createContext, runScript } = require("./load");
  const data = {
    [`${core.LEGACY_PROFILE_KEY_PREFIX}migrated`]: { crop: { x: 0, y: 0, width: 0.5, height: 0.5 } },
    [`${core.LEGACY_PROFILE_KEY_PREFIX}existing`]: { crop: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } },
    [`${core.PROFILE_KEY_PREFIX}existing`]: { crop: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 } },
    [`${core.LEGACY_KEY_PREFIX}channel_points_auto_claim`]: true,
    __stream_crop_channel_points_auto_claim: true,
    "__stream_crop_channel_points:streamer": 1,
    __stream_crop_view_hint_seen: true,
    __stream_crop_onboarding_complete: true,
    unrelated: 1
  };
  let onInstalled = null;
  const context = createContext({
    importScripts: (...files) => files.forEach((file) => runScript(context, `src/${file}`)),
    chrome: {
      runtime: {
        getURL: (p) => `chrome-extension://id/${p}`,
        getManifest: () => ({ content_scripts: [{ js: [], css: [], run_at: "document_idle" }] }),
        onInstalled: { addListener: (fn) => { onInstalled = fn; } },
        onMessage: { addListener: () => {} }
      },
      permissions: {
        contains: async () => false,
        onAdded: { addListener: () => {} },
        onRemoved: { addListener: () => {} }
      },
      scripting: {
        getRegisteredContentScripts: async () => [],
        unregisterContentScripts: async () => {}
      },
      commands: { onCommand: { addListener: () => {} } },
      storage: {
        local: {
          async get() { return structuredClone(data); },
          async set(values) { Object.assign(data, values); },
          async remove(keys) { for (const key of [].concat(keys)) delete data[key]; }
        }
      }
    }
  });
  runScript(context, "src/background.js");
  await onInstalled();
  assert.deepEqual(data, {
    [`${core.PROFILE_KEY_PREFIX}migrated`]: { crop: { x: 0, y: 0, width: 0.5, height: 0.5 } },
    [`${core.PROFILE_KEY_PREFIX}existing`]: { crop: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 } },
    unrelated: 1
  });
});

test("onInstalled removes retired keys even without legacy keys", async () => {
  const { createContext, runScript } = require("./load");
  const data = {
    __stream_crop_channel_points_auto_claim: true,
    __stream_crop_view_hint_seen: true,
    __stream_crop_onboarding_complete: true,
    [`${core.PROFILE_KEY_PREFIX}streamer`]: { version: 3 }
  };
  let onInstalled = null;
  const context = createContext({
    importScripts: (...files) => files.forEach((file) => runScript(context, `src/${file}`)),
    chrome: {
      runtime: {
        getURL: (p) => `chrome-extension://id/${p}`,
        getManifest: () => ({ content_scripts: [{ js: [], css: [], run_at: "document_idle" }] }),
        onInstalled: { addListener: (fn) => { onInstalled = fn; } },
        onMessage: { addListener: () => {} }
      },
      permissions: {
        contains: async () => false,
        onAdded: { addListener: () => {} },
        onRemoved: { addListener: () => {} }
      },
      scripting: {
        getRegisteredContentScripts: async () => [],
        unregisterContentScripts: async () => {}
      },
      commands: { onCommand: { addListener: () => {} } },
      storage: {
        local: {
          async get() { return structuredClone(data); },
          async set(values) { Object.assign(data, values); },
          async remove(keys) { for (const key of [].concat(keys)) delete data[key]; }
        }
      }
    }
  });
  runScript(context, "src/background.js");
  await onInstalled();
  assert.deepEqual(data, {
    [`${core.PROFILE_KEY_PREFIX}streamer`]: { version: 3 }
  });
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
