const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, runScript } = require("./load");

class FakeDocument {
  constructor() {
    this.body = new FakeElement(this);
    this.activeElement = this.body;
  }
}

class FakeElement {
  constructor(document) {
    this.ownerDocument = document;
    this.textContent = "";
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.listeners = {};
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.indeterminate = false;
    this.title = "";
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  querySelector() { return null; }
  getBoundingClientRect() { return { height: 20 }; }
  focus() { this.ownerDocument.activeElement = this; }
  addEventListener(type, listener) { (this.listeners[type] ??= new Set()).add(listener); }
  removeEventListener(type, listener) { this.listeners[type]?.delete(listener); }
  dispatch(type, extra = {}) {
    const event = { type, target: this, defaultPrevented: false, ...extra,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    for (const listener of [...(this.listeners[type] ?? [])]) listener(event);
    return event;
  }
  click() {
    if (this.disabled) return;
    const event = this.dispatch("click");
    if (this.isCheckbox && !event.defaultPrevented) {
      this.checked = !this.checked;
      this.dispatch("change");
    }
  }
}

function createStorage(initial = {}) {
  const listeners = new Set();
  const storage = {
    data: { ...initial },
    failReads: false,
    reads: 0,
    notify(changes) {
      for (const listener of [...listeners]) listener(changes, "local");
    },
    local: {
      async get(keys) {
        storage.reads += 1;
        if (storage.failReads) throw new Error("read failed");
        return keys === null ? structuredClone(storage.data) : {};
      },
      async set(values) {
        const changes = {};
        for (const [key, value] of Object.entries(values)) {
          changes[key] = { oldValue: storage.data[key], newValue: value };
          storage.data[key] = value;
        }
        storage.notify(changes);
      },
      async remove(keys) {
        const changes = {};
        for (const key of [].concat(keys)) {
          changes[key] = { oldValue: storage.data[key] };
          delete storage.data[key];
        }
        storage.notify(changes);
      }
    },
    onChanged: {
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
      get size() { return listeners.size; }
    }
  };
  return storage;
}

async function waitFor(condition, label) {
  for (let i = 0; i < 200; i += 1) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`timed out waiting for ${label}`);
}

function setup(initial = {}, { failReads = false } = {}) {
  const storage = createStorage(initial);
  storage.failReads = failReads;
  const context = createContext({ chrome: { storage } });
  runScript(context, "src/core.js");
  runScript(context, "src/settings.js");
  const document = new FakeDocument();
  const names = ["settingsTitle", "autoClaim", "autoClaimLabel", "autoClaimStatus", "retrySettings", "dataTitle",
    "summary", "deleteAll", "retry", "confirmPanel", "confirmTitle", "confirmDescription", "cancelDelete",
    "acceptDelete"];
  const elements = Object.fromEntries(names.map((name) => [name, new FakeElement(document)]));
  elements.autoClaim.isCheckbox = true;
  elements.confirmPanel.hidden = true;
  const deleting = [];
  const controller = context.StreamCropSettings.create({
    elements,
    t: context.StreamCropCore.createTranslator("en"),
    onDeletingChange: (value) => deleting.push(value)
  });
  return { storage, elements, controller, deleting, document, core: context.StreamCropCore };
}

const PROFILE = "__stream_crop_profile:";
const AUTO_CLAIM = "__stream_crop_channel_points_auto_claim";

test("settings describe what is saved, ignoring other extensions' data", async (t) => {
  const cases = [
    [{}, "No saved data.", "empty"],
    [{ unrelated: 1 }, "No saved data.", "empty"],
    [{ [AUTO_CLAIM]: false }, "Saved preferences", "ready"],
    [{ [`${PROFILE}a`]: {} }, "Profiles for 1 channel", "ready"],
    [{ [`${PROFILE}a`]: {}, [`${PROFILE}b`]: {}, [AUTO_CLAIM]: true }, "Profiles for 2 channels", "ready"]
  ];
  for (const [data, message, state] of cases) {
    await t.test(message, async () => {
      const { elements } = setup(data);
      await waitFor(() => elements.summary.dataset.state === state, state);
      assert.equal(elements.summary.textContent, message);
      assert.equal(elements.deleteAll.disabled, state !== "ready");
    });
  }
});

test("settings show the saved channel points preference", async () => {
  const { elements } = setup({ [AUTO_CLAIM]: true });
  await waitFor(() => !elements.autoClaim.disabled, "ready");
  assert.equal(elements.autoClaim.checked, true);
  assert.equal(elements.autoClaimStatus.textContent, "Automatic collection is on for all channels.");
});

test("toggling channel points saves the preference", async () => {
  const { elements, storage } = setup();
  await waitFor(() => !elements.autoClaim.disabled, "ready");
  elements.autoClaim.click();
  await waitFor(() => storage.data[AUTO_CLAIM] === true && elements.autoClaimStatus.dataset.state === "ready", "saved");
  assert.equal(elements.autoClaim.checked, true);
  assert.equal(elements.autoClaimStatus.textContent, "Automatic collection is on for all channels.");
  elements.autoClaim.click();
  await waitFor(() => storage.data[AUTO_CLAIM] === false && elements.autoClaimStatus.dataset.state === "ready", "saved off");
  assert.equal(elements.summary.textContent, "Saved preferences");
});

test("delete all asks for confirmation and removes only the extension's keys", async () => {
  const { elements, storage, deleting } = setup({ [`${PROFILE}a`]: {}, [AUTO_CLAIM]: true, unrelated: 1 });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  elements.deleteAll.click();
  assert.equal(elements.confirmPanel.hidden, false);
  assert.equal(elements.deleteAll.hidden, true);
  assert.equal(elements.autoClaim.disabled, true);
  elements.acceptDelete.click();
  await waitFor(() => elements.summary.textContent === "Extension data deleted", "deleted");
  assert.deepEqual(storage.data, { unrelated: 1 });
  assert.equal(elements.confirmPanel.hidden, true);
  assert.equal(elements.summary.dataset.state, "empty");
  assert.equal(elements.autoClaim.checked, false);
  assert.deepEqual(deleting, [true, false]);
});

test("cancelling the confirmation keeps the data", async () => {
  const { elements, storage } = setup({ [`${PROFILE}a`]: {} });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  elements.deleteAll.click();
  elements.cancelDelete.click();
  await waitFor(() => elements.confirmPanel.hidden, "closed");
  assert.equal(elements.deleteAll.hidden, false);
  assert.equal(elements.deleteAll.disabled, false);
  assert.deepEqual(Object.keys(storage.data), [`${PROFILE}a`]);
});

test("Escape closes the confirmation", async () => {
  const { elements } = setup({ [`${PROFILE}a`]: {} });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  elements.deleteAll.click();
  const event = elements.confirmPanel.dispatch("keydown", { key: "Escape" });
  assert.equal(event.defaultPrevented, true);
  await waitFor(() => elements.confirmPanel.hidden, "closed");
});

test("a failed read shows the error and Try again recovers", async () => {
  const { elements, storage } = setup({ [`${PROFILE}a`]: {} }, { failReads: true });
  await waitFor(() => elements.summary.dataset.state === "error", "error");
  assert.equal(elements.summary.textContent, "Could not load the saved data.");
  assert.equal(elements.retry.hidden, false);
  assert.equal(elements.retrySettings.hidden, false);
  assert.equal(elements.autoClaim.disabled, true);
  storage.failReads = false;
  elements.retry.click();
  await waitFor(() => elements.summary.dataset.state === "ready", "ready");
  assert.equal(elements.retry.hidden, true);
  assert.equal(elements.retrySettings.hidden, true);
});

test("changes from other tabs update the summary", async () => {
  const { elements, storage } = setup({ [`${PROFILE}a`]: {} });
  await waitFor(() => elements.summary.dataset.state === "ready", "ready");
  await storage.local.set({ [`${PROFILE}b`]: {}, unrelated: 1 });
  assert.equal(elements.summary.textContent, "Profiles for 2 channels");
  await storage.local.set({ [AUTO_CLAIM]: true });
  assert.equal(elements.autoClaim.checked, true);
  await storage.local.remove([`${PROFILE}a`, `${PROFILE}b`, AUTO_CLAIM]);
  assert.equal(elements.summary.textContent, "No saved data.");
});

test("destroy stops listening to storage and controls", async () => {
  const { elements, storage, controller } = setup({ [`${PROFILE}a`]: {} });
  await waitFor(() => elements.summary.dataset.state === "ready", "ready");
  controller.destroy();
  assert.equal(storage.onChanged.size, 0);
  for (const [name, element] of Object.entries(elements)) {
    const remaining = Object.entries(element.listeners).filter(([, listeners]) => listeners.size);
    assert.deepEqual(remaining.map(([type]) => type), [], `${name} still has listeners`);
  }
});
