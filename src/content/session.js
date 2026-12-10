(() => {
  if (globalThis.StreamCropSession || !globalThis.StreamCropCore) return;

  const core = globalThis.StreamCropCore;
  const resolvedUILanguage = core.resolveUILanguage(
    chrome.i18n.getUILanguage?.() ?? navigator.language
  );
  const t = core.createTranslator(resolvedUILanguage);
  const ui = globalThis.StreamCropUI.create({ t });
  const { findMainVideo, getChannelProfileKey } = globalThis.StreamCropVideo;
  const site = globalThis.StreamCropSites.getCurrentSite();
  const { settleProfileWrites } = globalThis.StreamCropProfileStorage;
  const { showPageToast } = globalThis.StreamCropPageToast.create({
    t, resolvedUILanguage, setButtonContent: ui.setButtonContent
  });
  const getProfileKeyChannel = (profileKey) => {
    const scope = site.getScope();
    return scope && scope.key === profileKey
      ? scope.label
      : (profileKey ?? "").replace(core.PROFILE_KEY_PREFIX, "");
  };
  const normalizeProfileName = (name, fallback = t("Profile")) => (
    core.normalizeProfileName(name, fallback)
  );
  const createProfileStore = (profile) => core.createProfileStore(profile, t);
  const normalizeProfileStore = (stored) => core.normalizeProfileStore(stored, t);
  const startCrop = (...args) => globalThis.StreamCropCrop.start(...args);
  const startSelection = (...args) => globalThis.StreamCropFrameEditor.start(...args);
  const CLOSED_MENU_STATE = Object.freeze({ view: "closed" });
  const STARTING_MENU_STATE = Object.freeze({ view: "starting" });
  let currentMode = null;
  let startOperation = null;
  let autoStartSuppressedKey = null;
  let idleMenuState = CLOSED_MENU_STATE;
  const modeListeners = new Set();
  const menuStateListeners = new Set();
  let menuStateNotifyQueued = false;
  const menuLink = globalThis.StreamCropMenuLink.create({
    getState: getMenuState,
    runCommand: runMenuCommand,
    onPresenceChange: onMenuPresenceChange
  });

  function onMenuPresenceChange() {
    if (currentMode) {
      currentMode.syncMenuPresence?.();
    } else if (!menuLink.open && !startOperation) {
      idleMenuState = CLOSED_MENU_STATE;
    }
  }

  function getMenuState() {
    if (currentMode) return currentMode.getMenuState();
    return startOperation && idleMenuState === CLOSED_MENU_STATE ? STARTING_MENU_STATE : idleMenuState;
  }

  function runMenuCommand(message) {
    if (currentMode) return currentMode.runMenuCommand?.(message);
    if (message.command !== "select-frame" || idleMenuState.view !== "empty" || startOperation) return null;
    const profileKey = getChannelProfileKey();
    if (!profileKey || idleMenuState.channel !== getProfileKeyChannel(profileKey)) {
      return { ok: false, reason: "not-ready" };
    }
    const video = findMainVideo();
    if (!video) return { ok: false, reason: "not-ready" };
    startSelection(video, { profileKey });
    return { ok: true };
  }

  function setIdleMenuState(state) {
    idleMenuState = state.view === "closed" ? CLOSED_MENU_STATE : Object.freeze({ ...state });
    publishMenuState();
  }

  function invalidateStaleEmptyMenu() {
    if (idleMenuState.view === "empty"
      && idleMenuState.channel !== getProfileKeyChannel(getChannelProfileKey())) {
      setIdleMenuState(CLOSED_MENU_STATE);
    }
  }

  function setCurrentMode({
    teardown, reveal, getMenuState: getModeMenuState, runMenuCommand: runModeMenuCommand = null,
    syncMenuPresence = null, activateProfileShortcut = null
  }) {
    currentMode = Object.freeze({
      teardown, reveal, getMenuState: getModeMenuState, runMenuCommand: runModeMenuCommand,
      syncMenuPresence, activateProfileShortcut
    });
    idleMenuState = CLOSED_MENU_STATE;
    publishMenuState();
    notifyModeChange();
  }

  function notifyModeChange() {
    for (const listener of modeListeners) {
      try {
        listener(currentMode);
      } catch (error) {
        console.error("Extension: a mode listener failed.", error);
      }
    }
  }

  function publishMenuState() {
    menuLink.publish();
    if (menuStateNotifyQueued) return;
    menuStateNotifyQueued = true;
    queueMicrotask(() => {
      menuStateNotifyQueued = false;
      const state = getMenuState();
      for (const listener of menuStateListeners) {
        try {
          listener(state);
        } catch (error) {
          console.error("Extension: a menu state listener failed.", error);
        }
      }
    });
  }

  function onMenuStateChange(listener) {
    menuStateListeners.add(listener);
    return () => menuStateListeners.delete(listener);
  }

  function onModeChange(listener) {
    modeListeners.add(listener);
    return () => modeListeners.delete(listener);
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
    operation.finished = new Promise((resolve) => { operation.finish = resolve; });
    startOperation = operation;
    publishMenuState();
    return operation;
  }

  function endStartOperation(operation) {
    if (startOperation !== operation) return;
    startOperation = null;
    operation.finish();
    publishMenuState();
  }

  function whenStartOperationEnds() {
    return startOperation?.finished ?? Promise.resolve();
  }

  function reportMissingProfileShortcut(shortcutSlot) {
    showPageToast(t(
      "No profile on this channel uses shortcut {number}.",
      { number: shortcutSlot }
    ));
  }

  async function startSavedMode(
    profileKey = getChannelProfileKey(),
    { reportStorageError = true, shortcutSlot = null, requireAutoStart = false } = {}
  ) {
    await settleProfileWrites(profileKey);
    const result = await loadProfileStore(profileKey);
    if (!result.ok) {
      if (reportStorageError) {
        showPageToast(t("Reload the page to try loading your saved profiles again."), {
          tone: "error"
        });
      }
      return "storage-error";
    }

    if (profileKey !== getChannelProfileKey() || currentMode) return "stale";
    if (requireAutoStart
      && (result.store?.autoStart !== true || profileKey === autoStartSuppressedKey)) {
      return "stale";
    }
    const currentVideo = findMainVideo();
    if (!currentVideo) return "stale";

    let shortcutActiveProfileChanged = false;
    if (shortcutSlot !== null) {
      const shortcutProfile = result.store?.profiles.find(
        (profile) => profile.shortcutSlot === shortcutSlot
      );
      if (!shortcutProfile) {
        reportMissingProfileShortcut(shortcutSlot);
        return "missing";
      }
      shortcutActiveProfileChanged = result.store.activeProfileId !== shortcutProfile.id;
      result.store.activeProfileId = shortcutProfile.id;
    }

    if (!startModeFromProfileStore(currentVideo, profileKey, result.store)) return "missing";
    if (shortcutSlot !== null) {
      await currentMode?.activateProfileShortcut?.(shortcutSlot, {
        persistActiveSelection: shortcutActiveProfileChanged
      });
    }
    return "started";
  }

  async function restartSavedMode(profileKey) {
    const operation = beginStartOperation();
    if (!operation) return false;
    try {
      return await startSavedMode(profileKey, { requireAutoStart: true }) === "started";
    } finally {
      endStartOperation(operation);
    }
  }

  function startModeFromProfileStore(video, profileKey, profileStore) {
    const profile = profileStore?.profiles.find(({ id }) => id === profileStore.activeProfileId);
    return Boolean(profile)
      && startCrop(video, profile.crop, profile, profileKey, profileStore, { persistOnStart: false });
  }

  function clearCurrentMode() {
    const mode = currentMode;
    currentMode = null;
    idleMenuState = CLOSED_MENU_STATE;
    mode?.teardown();
    publishMenuState();
    notifyModeChange();
  }

  function dismissCurrentMode() {
    autoStartSuppressedKey = getChannelProfileKey();
    clearCurrentMode();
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
    normalizeProfileStore, setCurrentMode, getCurrentMode, onModeChange, clearCurrentMode, dismissCurrentMode,
    getAutoStartSuppressedKey, setAutoStartSuppressedKey, isStarting, beginStartOperation,
    endStartOperation, whenStartOperationEnds, loadProfileStore, startSavedMode, restartSavedMode,
    startModeFromProfileStore, getMenuState, setIdleMenuState, invalidateStaleEmptyMenu,
    publishMenuState, onMenuStateChange,
    closeMenu: menuLink.close,
    isMenuOpen: () => menuLink.open
  });
})();
