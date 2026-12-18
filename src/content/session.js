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
  const { showPageToast, clearPageToast } = globalThis.StreamCropPageToast.create({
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
  const DONE = Object.freeze({ ok: true });
  const BUSY = Object.freeze({ ok: false, reason: "busy" });
  const NOT_READY = Object.freeze({ ok: false, reason: "not-ready" });
  let currentMode = null;
  let startOperation = null;
  let autoStartSuppressedKey = null;
  let idleMenuState = CLOSED_MENU_STATE;
  let sessionActive = true;
  let sessionGeneration = 0;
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
    if (!sessionActive) return null;
    if (currentMode) return currentMode.runMenuCommand?.(message);
    if (startOperation) return null;
    const { command } = message;
    const choosing = idleMenuState.view === "choose-profile";
    if (command === "select-frame" && idleMenuState.view === "empty") return selectFirstFrame();
    if (command === "select-frame" && choosing && idleMenuState.canAddProfile) return selectNewFrame();
    if (command === "start-profile" && choosing) return startChosenProfile(message.profileId);
    return null;
  }

  function getIdleMenuProfileKey() {
    const profileKey = getChannelProfileKey();
    return profileKey && idleMenuState.channel === getProfileKeyChannel(profileKey) ? profileKey : null;
  }

  function selectFirstFrame() {
    const profileKey = getIdleMenuProfileKey();
    const video = findMainVideo();
    if (!profileKey || !video) return NOT_READY;
    autoStartSuppressedKey = null;
    startSelection(video, { profileKey });
    return DONE;
  }

  async function selectNewFrame() {
    const generation = sessionGeneration;
    const profileKey = getIdleMenuProfileKey();
    if (!profileKey || !findMainVideo()) return NOT_READY;
    const operation = beginStartOperation();
    if (!operation) return BUSY;
    try {
      await settleProfileWrites(profileKey);
      const result = await loadProfileStore(profileKey);
      if (!sessionActive || generation !== sessionGeneration) return NOT_READY;
      if (!result.ok) {
        setIdleMenuState({ view: "error", reason: "storage" });
        return { ok: false, reason: "storage" };
      }
      const video = findMainVideo();
      const profileStore = core.appendNewProfile(result.store, t);
      if (currentMode || profileKey !== getChannelProfileKey()) return NOT_READY;
      if (!video || !profileStore) {
        await showProfileChoice(profileKey);
        return NOT_READY;
      }
      autoStartSuppressedKey = null;
      startSelection(video, { profileKey, profileStore });
      return DONE;
    } finally {
      endStartOperation(operation);
    }
  }

  async function startChosenProfile(profileId) {
    const generation = sessionGeneration;
    const choice = idleMenuState.profiles;
    if (typeof profileId !== "string" || !choice.profiles.some(({ id }) => id === profileId)) {
      return { ok: false, reason: "unknown-profile" };
    }
    const profileKey = getIdleMenuProfileKey();
    if (!profileKey) return NOT_READY;
    const operation = beginStartOperation();
    if (!operation) return BUSY;
    autoStartSuppressedKey = null;
    try {
      const outcome = await startSavedMode(profileKey, { profileId, reportStorageError: false });
      if (!sessionActive || generation !== sessionGeneration) return NOT_READY;
      if (outcome === "started" || currentMode) return DONE;
      if (outcome === "storage-error") {
        setIdleMenuState({ view: "error", reason: "storage" });
        return { ok: false, reason: "storage" };
      }
      if (profileKey === getChannelProfileKey()) await showProfileChoice(profileKey);
      return { ok: false, reason: outcome === "missing" ? "unknown-profile" : "not-ready" };
    } finally {
      endStartOperation(operation);
    }
  }

  async function showProfileChoice(profileKey) {
    const generation = sessionGeneration;
    await settleProfileWrites(profileKey);
    const result = await loadProfileStore(profileKey);
    if (!sessionActive || generation !== sessionGeneration || currentMode || profileKey !== getChannelProfileKey()) return;
    const channel = getProfileKeyChannel(profileKey);
    if (!result.ok) {
      setIdleMenuState({ view: "error", reason: "storage" });
    } else if (!result.store?.profiles.length) {
      setIdleMenuState({ view: "empty", channel });
    } else {
      const { store } = result;
      setIdleMenuState({
        view: "choose-profile",
        channel,
        canAddProfile: store.profiles.length < core.MAX_PROFILES_PER_CHANNEL,
        profiles: Object.freeze({
          activeProfileId: store.activeProfileId,
          profiles: Object.freeze(store.profiles.map(({ id, name, shortcutSlot }) => (
            Object.freeze({ id, name, shortcutSlot })
          )))
        })
      });
    }
  }

  function setIdleMenuState(state) {
    if (!sessionActive) {
      idleMenuState = CLOSED_MENU_STATE;
      return;
    }
    idleMenuState = state.view === "closed" ? CLOSED_MENU_STATE : Object.freeze({ ...state });
    publishMenuState();
  }

  function invalidateStaleEmptyMenu() {
    if ((idleMenuState.view === "empty" || idleMenuState.view === "choose-profile")
      && idleMenuState.channel !== getProfileKeyChannel(getChannelProfileKey())) {
      setIdleMenuState(CLOSED_MENU_STATE);
    }
  }

  function setCurrentMode({
    teardown, reveal, getMenuState: getModeMenuState, runMenuCommand: runModeMenuCommand = null,
    syncMenuPresence = null, activateProfileShortcut = null, isAwaitingCrop = null, applyCrop = null,
    getProfileKey = null
  }) {
    currentMode = Object.freeze({
      teardown, reveal, getMenuState: getModeMenuState, runMenuCommand: runModeMenuCommand,
      syncMenuPresence, activateProfileShortcut, isAwaitingCrop, applyCrop, getProfileKey
    });
    idleMenuState = CLOSED_MENU_STATE;
    publishMenuState();
  }

  function publishMenuState() {
    menuLink.publish();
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
      "No profile on shortcut {number}",
      { number: shortcutSlot }
    ));
  }

  async function startSavedMode(
    profileKey = getChannelProfileKey(),
    {
      reportStorageError = true, shortcutSlot = null, profileId = null, requireAutoStart = false,
      streamVisible = false, awaitingCrop = false, shouldAbort = null
    } = {}
  ) {
    const generation = sessionGeneration;
    await settleProfileWrites(profileKey);
    const result = await loadProfileStore(profileKey);
    if (!sessionActive || generation !== sessionGeneration) return "stale";
    if (!result.ok) {
      if (reportStorageError) {
        showPageToast(t("Could not load your profiles. Reload the page."), {
          tone: "error"
        });
      }
      return "storage-error";
    }

    if (profileKey !== getChannelProfileKey() || currentMode || shouldAbort?.()) return "stale";
    if (requireAutoStart
      && (result.store?.autoStart !== true || profileKey === autoStartSuppressedKey)) {
      return "stale";
    }
    const currentVideo = findMainVideo();
    if (!currentVideo) return "stale";

    let chosenProfile = null;
    let activeProfileChanged = false;
    if (shortcutSlot !== null || profileId !== null) {
      chosenProfile = result.store?.profiles.find((profile) => (
        profileId !== null ? profile.id === profileId : profile.shortcutSlot === shortcutSlot
      ));
      if (!chosenProfile) {
        if (shortcutSlot !== null) reportMissingProfileShortcut(shortcutSlot);
        return "missing";
      }
      activeProfileChanged = result.store.activeProfileId !== chosenProfile.id;
      result.store.activeProfileId = chosenProfile.id;
    }

    if (!startModeFromProfileStore(currentVideo, profileKey, result.store, {
      streamVisible, awaitingCrop
    })) return "missing";
    if (chosenProfile) {
      await currentMode?.activateProfileShortcut?.(chosenProfile.shortcutSlot, {
        persistActiveSelection: activeProfileChanged
      });
      if (!sessionActive || generation !== sessionGeneration) return "stale";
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

  function startModeFromProfileStore(video, profileKey, profileStore, modeOptions = {}) {
    if (!sessionActive) return false;
    const profile = profileStore?.profiles.find(({ id }) => id === profileStore.activeProfileId);
    return Boolean(profile)
      && startCrop(video, profile.crop, profile, profileKey, profileStore, modeOptions);
  }

  function clearCurrentMode() {
    const mode = currentMode;
    currentMode = null;
    idleMenuState = CLOSED_MENU_STATE;
    mode?.teardown();
    publishMenuState();
  }

  function dismissCurrentMode() {
    const profileKey = getChannelProfileKey() ?? currentMode?.getProfileKey?.() ?? null;
    if (profileKey) autoStartSuppressedKey = profileKey;
    clearCurrentMode();
  }

  function activateSession() {
    sessionGeneration += 1;
    sessionActive = true;
    menuLink.enable();
  }

  function deactivateSession() {
    sessionGeneration += 1;
    sessionActive = false;
    autoStartSuppressedKey = null;
    if (startOperation) {
      const operation = startOperation;
      startOperation = null;
      operation.finish();
    }
    clearCurrentMode();
    clearPageToast();
    menuLink.disable();
  }

  function isSessionActive() {
    return sessionActive;
  }

  function getSessionGeneration() {
    return sessionGeneration;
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
    endStartOperation, whenStartOperationEnds, loadProfileStore, startSavedMode, restartSavedMode,
    showProfileChoice,
    startModeFromProfileStore, getMenuState, setIdleMenuState, invalidateStaleEmptyMenu,
    publishMenuState,
    activateSession,
    deactivateSession,
    isSessionActive,
    getSessionGeneration,
    closeMenu: menuLink.close,
    isMenuOpen: () => menuLink.open,
    getMenuDisconnectCount: () => menuLink.disconnectCount
  });
})();
