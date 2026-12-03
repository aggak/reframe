const test = require("node:test");
const assert = require("node:assert/strict");
const { createContext, runScript } = require("./load");

class FakeDocument {
  constructor() {
    this.body = new FakeElement(this);
    this.activeElement = this.body;
    this.keepsFocusOnHiddenElements = false;
  }
}

class FakeElement {
  constructor(document) {
    this.ownerDocument = document;
    this.parent = null;
    this.textContent = "";
    this.dataset = {};
    this.style = {};
    this.attributes = {};
    this.listeners = {};
    this.isHidden = false;
    this.isDisabled = false;
    this.title = "";
  }
  get hidden() { return this.isHidden; }
  set hidden(value) {
    this.isHidden = Boolean(value);
    if (this.isHidden) this.blurIfContainsFocus();
  }
  get disabled() { return this.isDisabled; }
  set disabled(value) {
    this.isDisabled = Boolean(value);
    if (this.isDisabled) this.blurIfContainsFocus();
  }
  contains(element) {
    for (let node = element; node; node = node.parent) if (node === this) return true;
    return false;
  }
  blurIfContainsFocus() {
    if (this.ownerDocument.keepsFocusOnHiddenElements) return;
    if (this.contains(this.ownerDocument.activeElement)) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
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
    this.dispatch("click");
  }
}

function createStorage(initial = {}) {
  const listeners = new Set();
  const storage = {
    data: { ...initial },
    failReads: false,
    failRemove: false,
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
        if (storage.failRemove) throw new Error("remove failed");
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

function setup(initial = {}, { failReads = false, keepsFocusOnHiddenElements = false } = {}) {
  const storage = createStorage(initial);
  storage.failReads = failReads;
  const context = createContext({ chrome: { storage } });
  runScript(context, "src/core.js");
  runScript(context, "src/settings.js");
  const document = new FakeDocument();
  document.keepsFocusOnHiddenElements = keepsFocusOnHiddenElements;
  const names = ["settingsTitle", "dataTitle", "summary", "deleteAll", "retry", "confirmPanel",
    "confirmTitle", "confirmDescription", "cancelDelete", "acceptDelete"];
  const elements = Object.fromEntries(names.map((name) => [name, new FakeElement(document)]));
  elements.confirmPanel.hidden = true;
  for (const name of ["confirmTitle", "confirmDescription", "cancelDelete", "acceptDelete"]) {
    elements[name].parent = elements.confirmPanel;
  }
  context.StreamCropSettings.create({
    elements,
    t: context.StreamCropCore.createTranslator("en")
  });
  return { storage, elements, document, core: context.StreamCropCore };
}

const PROFILE = "__stream_crop_profile:";
const LEGACY_PREFERENCE = "__twitch_facecam_old_setting";

test("settings describe what is saved, ignoring other extensions' data", async (t) => {
  const cases = [
    [{}, "No saved data.", "empty"],
    [{ unrelated: 1 }, "No saved data.", "empty"],
    [{ __stream_crop_view_hint_seen: true, __stream_crop_onboarding_complete: true }, "No saved data.", "empty"],
    [{ [LEGACY_PREFERENCE]: true }, "Saved preferences", "ready"],
    [{ [`${PROFILE}a`]: {} }, "Profiles for 1 channel", "ready"],
    [{ [`${PROFILE}a`]: {}, [`${PROFILE}b`]: {}, [LEGACY_PREFERENCE]: true }, "Profiles for 2 channels", "ready"]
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

test("delete all asks for confirmation and removes only the extension's keys", async () => {
  const { elements, storage, document } = setup({ [`${PROFILE}a`]: {}, [LEGACY_PREFERENCE]: true, unrelated: 1 });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  elements.deleteAll.focus();
  elements.deleteAll.click();
  assert.equal(elements.confirmPanel.hidden, false);
  assert.equal(elements.deleteAll.hidden, true);
  assert.equal(document.activeElement, elements.cancelDelete);
  elements.acceptDelete.focus();
  elements.acceptDelete.click();
  await waitFor(() => elements.summary.textContent === "Extension data deleted", "deleted");
  assert.deepEqual(storage.data, { unrelated: 1 });
  assert.equal(elements.confirmPanel.hidden, true);
  assert.equal(elements.summary.dataset.state, "empty");
  assert.equal(elements.deleteAll.disabled, true);
  assert.equal(document.activeElement, elements.summary);
});

test("cancelling the confirmation keeps the data", async () => {
  const { elements, storage, document } = setup({ [`${PROFILE}a`]: {} });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  elements.deleteAll.focus();
  elements.deleteAll.click();
  assert.equal(document.activeElement, elements.cancelDelete);
  elements.cancelDelete.click();
  await waitFor(() => elements.confirmPanel.hidden, "closed");
  await waitFor(() => document.activeElement === elements.deleteAll, "focus on Delete all data");
  assert.equal(elements.deleteAll.hidden, false);
  assert.equal(elements.deleteAll.disabled, false);
  assert.deepEqual(Object.keys(storage.data), [`${PROFILE}a`]);
});

test("Escape closes the confirmation", async () => {
  const { elements, document } = setup({ [`${PROFILE}a`]: {} });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  elements.deleteAll.focus();
  elements.deleteAll.click();
  assert.equal(document.activeElement, elements.cancelDelete);
  const event = elements.confirmPanel.dispatch("keydown", { key: "Escape" });
  assert.equal(event.defaultPrevented, true);
  await waitFor(() => elements.confirmPanel.hidden, "closed");
  await waitFor(() => document.activeElement === elements.deleteAll, "focus on Delete all data");
});

test("a failed read shows the error and Try again recovers", async () => {
  const { elements, storage, document } = setup({ [`${PROFILE}a`]: {} }, { failReads: true });
  await waitFor(() => elements.summary.dataset.state === "error", "error");
  assert.equal(elements.summary.textContent, "Could not load the saved data.");
  assert.equal(elements.retry.hidden, false);
  assert.equal(elements.deleteAll.disabled, true);
  elements.retry.focus();
  elements.retry.click();
  await waitFor(() => elements.summary.dataset.state === "error" && !elements.retry.disabled, "error again");
  assert.equal(document.activeElement, elements.retry);
  storage.failReads = false;
  elements.retry.click();
  await waitFor(() => elements.summary.dataset.state === "ready", "ready");
  assert.equal(elements.retry.hidden, true);
  assert.equal(elements.deleteAll.disabled, false);
  assert.equal(document.activeElement, elements.deleteAll);
});

test("a failed deletion keeps the data and moves focus to Try again", async () => {
  const { elements, storage, document } = setup({ [`${PROFILE}a`]: {}, unrelated: 1 });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  storage.failRemove = true;
  elements.deleteAll.focus();
  elements.deleteAll.click();
  elements.acceptDelete.focus();
  elements.acceptDelete.click();
  await waitFor(() => elements.summary.dataset.state === "error", "error");
  assert.equal(elements.summary.textContent, "Could not delete the saved data.");
  assert.deepEqual(storage.data, { [`${PROFILE}a`]: {}, unrelated: 1 });
  assert.equal(elements.confirmPanel.hidden, true);
  assert.equal(elements.deleteAll.disabled, true);
  assert.equal(elements.retry.hidden, false);
  assert.equal(document.activeElement, elements.retry);
  storage.failRemove = false;
  elements.retry.click();
  await waitFor(() => elements.summary.dataset.state === "ready", "ready");
  assert.equal(document.activeElement, elements.deleteAll);
});

test("changes from other tabs update the summary", async () => {
  const { elements, storage } = setup({ [`${PROFILE}a`]: {} });
  await waitFor(() => elements.summary.dataset.state === "ready", "ready");
  await storage.local.set({ [`${PROFILE}b`]: {}, unrelated: 1 });
  assert.equal(elements.summary.textContent, "Profiles for 2 channels");
  await storage.local.set({ [LEGACY_PREFERENCE]: true });
  assert.equal(elements.summary.textContent, "Profiles for 2 channels");
  await storage.local.remove([`${PROFILE}a`, `${PROFILE}b`]);
  assert.equal(elements.summary.textContent, "Saved preferences");
  await storage.local.remove([LEGACY_PREFERENCE]);
  assert.equal(elements.summary.textContent, "No saved data.");
});

test("Try again that finds no saved data moves focus to the summary", async () => {
  const { elements, storage, document } = setup({}, { failReads: true });
  await waitFor(() => elements.summary.dataset.state === "error", "error");
  storage.failReads = false;
  elements.retry.focus();
  elements.retry.click();
  await waitFor(() => elements.summary.dataset.state === "empty", "empty");
  assert.equal(elements.deleteAll.disabled, true);
  assert.equal(document.activeElement, elements.summary);
});

test("confirmation closes itself and moves focus to summary when another tab deletes all data", async () => {
  const { elements, storage, document } = setup({ [`${PROFILE}a`]: {} });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  elements.deleteAll.focus();
  elements.deleteAll.click();
  assert.equal(elements.confirmPanel.hidden, false);
  await storage.local.remove([`${PROFILE}a`]);
  await waitFor(() => elements.confirmPanel.hidden, "closed");
  await waitFor(() => document.activeElement === elements.summary, "focus on summary");
  assert.equal(elements.deleteAll.hidden, false);
  assert.equal(elements.deleteAll.disabled, true);
  assert.equal(elements.summary.dataset.state, "empty");
  assert.equal(elements.summary.textContent, "No saved data.");
});

test("a failed deletion moves focus to Try again while the hidden button still holds it", async () => {
  const { elements, storage, document } = setup({ [`${PROFILE}a`]: {} }, { keepsFocusOnHiddenElements: true });
  await waitFor(() => !elements.deleteAll.disabled, "ready");
  storage.failRemove = true;
  elements.deleteAll.focus();
  elements.deleteAll.click();
  elements.acceptDelete.focus();
  elements.acceptDelete.click();
  await waitFor(() => elements.summary.dataset.state === "error", "error");
  assert.equal(document.activeElement, elements.retry);
});
