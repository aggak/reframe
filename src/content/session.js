(() => {
  if (globalThis.StreamCropSession || !globalThis.StreamCropCore) return;

  const core = globalThis.StreamCropCore;
  const resolvedUILanguage = core.resolveUILanguage(
    chrome.i18n.getUILanguage?.() ?? navigator.language
  );
  const t = core.createTranslator(resolvedUILanguage);
  const ui = globalThis.StreamCropUI.create({ t });
  const { findMainVideo } = globalThis.StreamCropVideo;
  const { settleProfileWrites } = globalThis.StreamCropProfileStorage;
  const { showPageToast } = globalThis.StreamCropPageToast.create({
    t, resolvedUILanguage, setButtonContent: ui.setButtonContent
  });
  const getChannelProfileKey = () => core.getChannelProfileKey(location.pathname);
  const getProfileKeyChannel = (profileKey) => (
    (profileKey ?? "").replace(core.PROFILE_KEY_PREFIX, "")
  );
  const normalizeProfileName = (name, fallback = t("Profile")) => (
    core.normalizeProfileName(name, fallback)
  );
  const createProfileStore = (profile) => core.createProfileStore(profile, t);
  const normalizeProfileStore = (stored) => core.normalizeProfileStore(stored, t);
  const startCrop = (...args) => globalThis.StreamCropCrop.start(...args);
  const startEmptyControls = (...args) => globalThis.StreamCropEmptyControls.start(...args);
  let currentMode = null;
  let startOperation = null;
  let autoStartSuppressedKey = null;

  function setCurrentMode({
    teardown, reveal, manageProfiles, activateProfileShortcut = null, updateMenuProfiles = null
  }) {
    currentMode = Object.freeze({
      teardown, reveal, manageProfiles, activateProfileShortcut, updateMenuProfiles
    });
  }

  function getCurrentMode() {
    return currentMode;
  }

  function getAutoStartSuppressedKey() {
    return autoStartSuppressedKey;
  }

  function setAutoStartSuppressedKey(profileKey) {
    autoStartSuppressedKey = profileKey;
  }

  function isStarting() {
    return Boolean(startOperation);
  }

  function beginStartOperation() {
    if (startOperation) return null;
    const operation = {};
    startOperation = operation;
    return operation;
  }

  function endStartOperation(operation) {
    if (startOperation === operation) startOperation = null;
  }

  function reportMissingProfileShortcut(shortcutSlot) {
    showPageToast(t(
      "No profile on this channel uses shortcut {number}.",
      { number: shortcutSlot }
    ));
  }

  async function startSavedMode(
    profileKey = getChannelProfileKey(),
    {
      openWhenMissing = true, reportStorageError = true, shortcutSlot = null,
      requireAutoStart = false, expandMenu = true
    } = {}
  ) {
    await settleProfileWrites(profileKey);
    const result = await loadProfileStore(profileKey);
    if (!result.ok) {
      if (reportStorageError) {
        showPageToast(t("Reload the page to try loading your saved profiles again."), {
          tone: "error"
        });
      }
      return false;
    }

    if (profileKey !== getChannelProfileKey() || currentMode) return false;
    if (requireAutoStart
      && (result.store?.autoStart !== true || profileKey === autoStartSuppressedKey)) {
      return false;
    }
    const currentVideo = findMainVideo();
    if (!currentVideo) return false;

    let shortcutActiveProfileChanged = false;
    if (shortcutSlot !== null) {
      const shortcutProfile = result.store?.profiles.find(
        (profile) => profile.shortcutSlot === shortcutSlot
      );
      if (!shortcutProfile) {
        reportMissingProfileShortcut(shortcutSlot);
        return false;
      }
      shortcutActiveProfileChanged = result.store.activeProfileId !== shortcutProfile.id;
      result.store.activeProfileId = shortcutProfile.id;
    }

    const started = startModeFromProfileStore(
      currentVideo,
      profileKey,
      result.store,
      { openWhenMissing, expandMenu }
    );
    if (started && shortcutSlot !== null) {
      await currentMode?.activateProfileShortcut?.(shortcutSlot, {
        persistActiveSelection: shortcutActiveProfileChanged
      });
    }
    return started;
  }

  async function restartSavedMode(profileKey) {
    const operation = beginStartOperation();
    if (!operation) return false;
    try {
      return await startSavedMode(profileKey, { openWhenMissing: false, requireAutoStart: true });
    } finally {
      endStartOperation(operation);
    }
  }

  function startModeFromProfileStore(
    video,
    profileKey,
    profileStore,
    { openWhenMissing = true, expandMenu = true } = {}
  ) {
    const profile = profileStore?.profiles.find(({ id }) => id === profileStore.activeProfileId);

    if (profile) {
      startCrop(video, profile.crop, profile, profileKey, profileStore, { persistOnStart: false });
      return true;
    }

    if (openWhenMissing) {
      startEmptyControls(video, profileKey, { menuOpen: expandMenu });
      return true;
    }
    return false;
  }

  function publishProfileState(state) {
    currentMode?.updateMenuProfiles?.(state);
  }

  function clearCurrentMode() {
    const mode = currentMode;
    currentMode = null;
    mode?.teardown();
  }

  function dismissCurrentMode() {
    autoStartSuppressedKey = getChannelProfileKey();
    clearCurrentMode();
    publishProfileState(null);
  }

  async function loadProfileStore(profileKey) {
    if (!profileKey) return { ok: true, store: null };

    try {
      const stored = (await chrome.storage.local.get(profileKey))[profileKey];
      return { ok: true, store: normalizeProfileStore(stored) };
    } catch (error) {
      console.error("Extension: could not read saved profiles.", error);
      return { ok: false, store: null };
    }
  }

  globalThis.StreamCropSession = Object.freeze({
    t, resolvedUILanguage, ui, showPageToast, reportMissingProfileShortcut,
    getChannelProfileKey, getProfileKeyChannel, normalizeProfileName, createProfileStore,
    normalizeProfileStore, setCurrentMode, getCurrentMode, clearCurrentMode, dismissCurrentMode,
    getAutoStartSuppressedKey, setAutoStartSuppressedKey, isStarting, beginStartOperation,
    endStartOperation, loadProfileStore, startSavedMode, restartSavedMode,
    startModeFromProfileStore, publishProfileState
  });
})();
