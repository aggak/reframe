const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore, plain } = require("./load");

const core = loadCore();
const crop = (x = 0.1, y = 0.2, width = 0.4, height = 0.3) => ({ x, y, width, height });

function storedProfile(id, extra = {}) {
  return { id, name: id.toUpperCase(), crop: crop(), viewMode: "player", ...extra };
}

test("normalizeProfile rejects a profile without a valid crop", () => {
  assert.equal(core.normalizeProfile(null), null);
  assert.equal(core.normalizeProfile({}), null);
  assert.equal(core.normalizeProfile({ crop: { x: 0, y: 0, width: 0, height: 0.5 } }), null);
});

test("normalizeProfile fills defaults for missing or invalid settings", () => {
  const profile = plain(core.normalizeProfile({ crop: crop(), zoom: "big", viewMode: "tv", fitMode: "stretch" }));
  assert.deepEqual(profile, {
    crop: crop(),
    viewMode: "player"
  });
});

test("normalizeProfile keeps valid settings and ignores legacy zoom and fitMode", () => {
  const profile = plain(core.normalizeProfile({ crop: crop(), zoom: 20, viewMode: "fullscreen", fitMode: "cover" }));
  assert.equal(profile.viewMode, "fullscreen");
  assert.equal("zoom" in profile, false);
  assert.equal("fitMode" in profile, false);
});

test("normalizeProfile includes thumbnail only when the profile has one", () => {
  assert.equal("thumbnail" in core.normalizeProfile({ crop: crop() }), false);
  const profile = plain(core.normalizeProfile({
    crop: crop(),
    thumbnail: { enabled: 1, crop: crop(0, 0, 2, 2), corner: "middle", size: "huge" }
  }));
  assert.deepEqual(profile.thumbnail, {
    enabled: false, crop: { x: 0, y: 0, width: 1, height: 1 }, corner: "bottom-right", size: "small"
  });
});

test("updateProfileThumbnailCrop enables the thumbnail with the new crop", () => {
  const profile = core.normalizeProfile({ crop: crop() });
  const updated = plain(core.updateProfileThumbnailCrop(profile, crop(0.5, 0.5, 0.2, 0.2)));
  assert.deepEqual(updated.thumbnail, {
    enabled: true, crop: crop(0.5, 0.5, 0.2, 0.2), corner: "bottom-right", size: "small"
  });
  assert.equal(core.updateProfileThumbnailCrop(profile, null), null);
  assert.equal(core.updateProfileThumbnailCrop({}, crop()), null);
});

test("normalizeProfileName trims, collapses spaces and limits the length", () => {
  assert.equal(core.normalizeProfileName("  Face   cam \n"), "Face cam");
  assert.equal(core.normalizeProfileName("   "), "Profile");
  assert.equal(core.normalizeProfileName(42, "Fallback"), "Fallback");
  assert.equal(core.normalizeProfileName("x".repeat(40)).length, core.MAX_PROFILE_NAME_LENGTH);
});

test("the typing limit is shorter than the stored limit, so older long names are kept", () => {
  assert.ok(core.PROFILE_NAME_INPUT_LENGTH < core.MAX_PROFILE_NAME_LENGTH);
  const name = "A name saved before the limit";
  assert.ok(name.length > core.PROFILE_NAME_INPUT_LENGTH);
  const store = core.normalizeProfileStore({ version: 3, profiles: [storedProfile("a", { name })] });
  assert.equal(store.profiles[0].name, name);
});

test("shortenProfileName cuts only names longer than the typing limit", () => {
  const exact = "x".repeat(core.PROFILE_NAME_INPUT_LENGTH);
  assert.equal(core.shortenProfileName("Face cam"), "Face cam");
  assert.equal(core.shortenProfileName(exact), exact);
  assert.equal(core.shortenProfileName(`${exact}y`), `${"x".repeat(core.PROFILE_NAME_INPUT_LENGTH - 1)}…`);
  assert.equal(core.shortenProfileName("Eighteen characters and more"), "Eighteen characters…");
  assert.equal(core.shortenProfileName(null), "");
});

test("createProfileId returns unique ids, with or without crypto.randomUUID", () => {
  const ids = new Set(Array.from({ length: 50 }, () => core.createProfileId()));
  assert.equal(ids.size, 50);
  const withoutCrypto = loadCore({ crypto: undefined });
  const fallback = withoutCrypto.createProfileId();
  assert.match(fallback, /^profile_[a-z0-9]+_[a-z0-9]+$/);
  assert.notEqual(fallback, withoutCrypto.createProfileId());
});

test("getAvailableProfileShortcutSlot returns the first free slot from 1 to 3", () => {
  assert.equal(core.getAvailableProfileShortcutSlot(), 1);
  assert.equal(core.getAvailableProfileShortcutSlot([{ shortcutSlot: 1 }, { shortcutSlot: 3 }]), 2);
  assert.equal(core.getAvailableProfileShortcutSlot([{ shortcutSlot: 7 }, null, { shortcutSlot: 1.5 }]), 1);
  assert.equal(core.getAvailableProfileShortcutSlot([1, 2, 3].map((shortcutSlot) => ({ shortcutSlot }))), null);
});

test("createProfileStore wraps one profile as the translated default profile", () => {
  const store = plain(core.createProfileStore({ crop: crop() }, (text) => `pt:${text}`));
  assert.equal(store.version, core.PROFILE_STORE_VERSION);
  assert.equal(store.autoStart, false);
  assert.equal(store.activeProfileId, core.DEFAULT_PROFILE_ID);
  assert.equal(store.profiles.length, 1);
  assert.equal(store.profiles[0].name, "pt:Default");
  assert.equal(store.profiles[0].shortcutSlot, 1);
  assert.equal(core.createProfileStore({ crop: null }), null);
});

test("normalizeProfileStore migrates a version 1 profile into a store", () => {
  const store = core.normalizeProfileStore({ crop: crop(), zoom: 2, viewMode: "fullscreen", fitMode: "cover" });
  assert.equal(store.version, core.PROFILE_STORE_VERSION);
  assert.equal(store.profiles[0].id, core.DEFAULT_PROFILE_ID);
  assert.equal(store.profiles[0].viewMode, "fullscreen");
  assert.equal("zoom" in store.profiles[0], false);
  assert.equal("fitMode" in store.profiles[0], false);
  assert.equal(core.normalizeProfileStore(null), null);
  assert.equal(core.normalizeProfileStore({ version: 9, profiles: [] }), null);
});

test("normalizeProfileStore upgrades version 2 and keeps valid data", () => {
  const store = plain(core.normalizeProfileStore({
    version: 2,
    autoStart: true,
    activeProfileId: "b",
    profiles: [storedProfile("a", { shortcutSlot: 2 }), storedProfile("b", { shortcutSlot: 1 })]
  }));
  assert.equal(store.version, 3);
  assert.equal(store.autoStart, true);
  assert.equal(store.activeProfileId, "b");
  assert.deepEqual(store.profiles.map(({ id, shortcutSlot }) => [id, shortcutSlot]), [["a", 2], ["b", 1]]);
});

test("normalizeProfileStore drops invalid profiles and keeps at most three valid ones", () => {
  const store = core.normalizeProfileStore({
    version: 3,
    profiles: [storedProfile("a"), { id: "broken" }, storedProfile("b"), storedProfile("c"), storedProfile("d")]
  });
  assert.deepEqual(plain(store.profiles.map(({ id }) => id)), ["a", "b", "c"]);
  assert.equal(core.normalizeProfileStore({ version: 3, profiles: [{ id: "broken" }] }), null);
  assert.equal(core.normalizeProfileStore({ version: 3, profiles: "x" }), null);
});

test("normalizeProfileStore repairs duplicate ids and shortcut slots", () => {
  const store = core.normalizeProfileStore({
    version: 3,
    profiles: [
      storedProfile("same", { shortcutSlot: 2 }),
      storedProfile("same", { shortcutSlot: 2 }),
      storedProfile("other", { shortcutSlot: 9 })
    ]
  });
  const ids = store.profiles.map(({ id }) => id);
  assert.equal(ids[0], "same");
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(plain(store.profiles.map(({ shortcutSlot }) => shortcutSlot)), [2, 1, 3]);
});

test("normalizeProfileStore names unnamed profiles and falls back to the first active profile", () => {
  const translate = (text, values = {}) => `${text.replace("{number}", values.number)}!`;
  const store = core.normalizeProfileStore({
    version: 3,
    autoStart: "yes",
    activeProfileId: "missing",
    profiles: [storedProfile("a", { name: "  " }), storedProfile("b", { name: undefined })]
  }, translate);
  assert.deepEqual(plain(store.profiles.map(({ name }) => name)), ["Profile 1!", "Profile 2!"]);
  assert.equal(store.activeProfileId, "a");
  assert.equal(store.autoStart, false);
});

test("normalizeProfileStore limits stored ids to 80 characters", () => {
  const store = core.normalizeProfileStore({ version: 3, profiles: [storedProfile("x".repeat(100))] });
  assert.equal(store.profiles[0].id, "x".repeat(80));
});

test("normalizeProfile keeps one thumbnail from a profile saved with two", () => {
  const first = { crop: crop(0.1, 0.1, 0.3, 0.3), corner: "top-right", size: "medium" };
  const second = { crop: crop(0.6, 0.1, 0.2, 0.4), corner: "top-left", size: "large" };
  const cases = [
    { firstOn: true, secondOn: false, kept: first },
    { firstOn: false, secondOn: true, kept: second },
    { firstOn: true, secondOn: true, kept: first },
    { firstOn: false, secondOn: false, kept: first }
  ];
  for (const { firstOn, secondOn, kept } of cases) {
    const saved = {
      crop: crop(),
      thumbnail: { ...first, enabled: firstOn },
      secondaryThumbnail: { ...second, enabled: secondOn }
    };
    const expected = { ...kept, enabled: firstOn || secondOn };
    const profile = plain(core.normalizeProfile(saved));
    assert.deepEqual(profile.thumbnail, expected, `first ${firstOn}, second ${secondOn}`);
    assert.equal("secondaryThumbnail" in profile, false);
    assert.deepEqual(plain(core.normalizeProfile(profile)), profile);
    const [stored] = plain(core.normalizeProfileStore({ version: 3, profiles: [storedProfile("a", saved)] })).profiles;
    assert.deepEqual(stored.thumbnail, expected);
    assert.equal("secondaryThumbnail" in stored, false);
  }
});

test("normalizeProfile keeps the second thumbnail of a profile that only had that one", () => {
  const profile = plain(core.normalizeProfile({ crop: crop(), secondaryThumbnail: { enabled: true } }));
  assert.deepEqual(profile.thumbnail, { enabled: true, crop: null, corner: "bottom-left", size: "small" });
  assert.equal("secondaryThumbnail" in profile, false);
});

test("normalizeProfile keeps a hidden second thumbnail when there is no first one", () => {
  const area = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
  const profile = plain(core.normalizeProfile({ crop: crop(),
    secondaryThumbnail: { enabled: false, corner: "top-left", crop: area } }));
  assert.deepEqual(profile.thumbnail, { enabled: false, crop: area, corner: "top-left", size: "small" });
});

test("appendNewProfile adds an active profile with the next free shortcut and a unique name", () => {
  const store = core.normalizeProfileStore({
    version: 3,
    activeProfileId: "b",
    profiles: [storedProfile("a", { name: "Profile 2", shortcutSlot: 1 }), storedProfile("b", { shortcutSlot: 3 })]
  });
  const next = plain(core.appendNewProfile(store, (text, values) => text.replace("{number}", values.number)));
  assert.equal(next.profiles.length, 3);
  const added = next.profiles[2];
  assert.equal(next.activeProfileId, added.id);
  assert.notEqual(added.id, "a");
  assert.notEqual(added.id, "b");
  assert.equal(added.shortcutSlot, 2);
  assert.equal(added.name, "Profile 3");
  assert.deepEqual(added.crop, plain(store.profiles[1].crop));
  assert.equal(store.profiles.length, 2);
  assert.equal(store.activeProfileId, "b");
});

test("appendNewProfile refuses a full or empty store", () => {
  const full = core.normalizeProfileStore({
    version: 3,
    profiles: [storedProfile("a"), storedProfile("b"), storedProfile("c")]
  });
  assert.equal(core.appendNewProfile(full), null);
  assert.equal(core.appendNewProfile(null), null);
  assert.equal(core.appendNewProfile({ profiles: [] }), null);
});
