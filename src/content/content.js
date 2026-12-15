(() => {
  if (globalThis.__streamCropLoaded) return;

  const core = globalThis.StreamCropCore;
  if (!core) {
    console.error("Extension: core module is unavailable.");
    return;
  }
  globalThis.__streamCropLoaded = true;
  const { MAX_PROFILES_PER_CHANNEL, isRuntimeMessage } = core;
  const {
    t, getChannelProfileKey, getProfileKeyChannel, showPageToast, getCurrentMode, clearCurrentMode,
    setAutoStartSuppressedKey, beginStartOperation, endStartOperation, whenStartOperationEnds,
    startSavedMode, showProfileChoice, getMenuState, setIdleMenuState, isMenuOpen,
    getMenuDisconnectCount, activateSession, deactivateSession, isSessionActive, getSessionGeneration
  } = globalThis.StreamCropSession;
  const {
    findMainVideo, waitForMainVideo, waitForProfileKey, isCandidatePage
  } = globalThis.StreamCropVideo;
  const { matchSite } = globalThis.StreamCropSites;
  let tornDown = false;
  let stopAutoStart = null;
  let stopPlayerButton = null;

  activateSession();

  function teardownExtension() {
    if (tornDown) return;
    tornDown = true;
    chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    window.removeEventListener("keydown", onWindowKeyDown, true);
    stopAutoStart?.();
    stopAutoStart = null;
    stopPlayerButton?.();
    stopPlayerButton = null;
    deactivateSession();
    globalThis.__streamCropLoaded = false;
  }

  function onRuntimeMessage(message, sender) {
    if (sender.id !== chrome.runtime.id) return undefined;
    if (isRuntimeMessage(message, "site-access-revoked")) {
      const currentSiteId = matchSite(location.href)?.id;
      if (currentSiteId && Array.isArray(message.siteIds) && message.siteIds.includes(currentSiteId)) {
        teardownExtension();
      }
      return undefined;
    }
    if (tornDown || !isSessionActive()) return undefined;
    if (isRuntimeMessage(message, "open-crop")) {
      setAutoStartSuppressedKey(null);
      void openFromMenu();
      return undefined;
    }
    if (isRuntimeMessage(message, "open-toolbar-menu")) {
      void openFromMenu({ startMode: true, awaitingCrop: true });
      return undefined;
    }
    if (isRuntimeMessage(message, "open-menu")) {
      void openFromMenu({ startMode: false });
      return undefined;
    }
    if (
      isRuntimeMessage(message, "activate-profile-shortcut")
      && Number.isInteger(message.shortcutSlot)
      && message.shortcutSlot >= 1
      && message.shortcutSlot <= MAX_PROFILES_PER_CHANNEL
    ) {
      setAutoStartSuppressedKey(null);
      void activateProfileShortcut(message.shortcutSlot);
    }
    return undefined;
  }

  function onWindowKeyDown(event) {
    if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.code !== "KeyR") return;
    event.preventDefault();
    void chrome.runtime.sendMessage({ type: "test-open-crop" });
  }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  window.addEventListener("keydown", onWindowKeyDown, true);

  function handleActiveMode(startMode, awaitingCrop) {
    const mode = getCurrentMode();
    if (!mode) return false;
    if (mode.isAwaitingCrop?.()) {
      if (!startMode) {
        clearCurrentMode();
        return false;
      }
      if (!awaitingCrop) mode.applyCrop?.();
      return true;
    }
    mode.reveal?.();
    return true;
  }

  async function openFromMenu({ startMode = true, awaitingCrop = false } = {}) {
    const generationAtStart = getSessionGeneration();
    const disconnectCountAtStart = getMenuDisconnectCount();
    const menuClosedSinceStart = () => tornDown || !isSessionActive() || getSessionGeneration() !== generationAtStart || (
      awaitingCrop && !isMenuOpen() && getMenuDisconnectCount() > disconnectCountAtStart
    );
    if (handleActiveMode(startMode, awaitingCrop)) return;
    let operation = beginStartOperation();
    if (!operation) {
      await whenStartOperationEnds();
      if (menuClosedSinceStart()) return;
      if (handleActiveMode(startMode, awaitingCrop)) return;
      const { view } = getMenuState();
      if (view !== "closed" && !(startMode && view === "choose-profile")) return;
      operation = beginStartOperation();
      if (!operation) return;
    }
    try {
      let profileKey = getChannelProfileKey();
      if (!profileKey && isCandidatePage()) {
        setIdleMenuState({ view: "starting", waitingForVideo: true });
        profileKey = await waitForProfileKey();
      }
      if (menuClosedSinceStart()) {
        setIdleMenuState({ view: "closed" });
        return;
      }
      if (!profileKey) {
        setIdleMenuState({ view: "error", reason: isCandidatePage() ? "no-video" : "no-channel" });
        return;
      }
      setIdleMenuState({ view: "starting" });
      if (!findMainVideo()) {
        setIdleMenuState({ view: "starting", waitingForVideo: true });
        if (!await waitForMainVideo(profileKey)) {
          setIdleMenuState(menuClosedSinceStart() || profileKey !== getChannelProfileKey()
            ? { view: "closed" }
            : { view: "error", reason: "no-video" });
          return;
        }
      }
      if (menuClosedSinceStart()) {
        setIdleMenuState({ view: "closed" });
        return;
      }
      if (!startMode) {
        await showProfileChoice(profileKey);
        return;
      }
      const outcome = await startSavedMode(profileKey, {
        reportStorageError: false,
        streamVisible: awaitingCrop,
        awaitingCrop,
        shouldAbort: menuClosedSinceStart
      });
      if (outcome === "started" || getCurrentMode()) return;
      if (menuClosedSinceStart()) {
        setIdleMenuState({ view: "closed" });
        return;
      }
      setIdleMenuState(outcome === "missing"
        ? { view: "empty", channel: getProfileKeyChannel(profileKey) }
        : { view: "error", reason: outcome === "storage-error" ? "storage" : "no-video" });
    } finally {
      endStartOperation(operation);
    }
  }

  async function activateProfileShortcut(shortcutSlot) {
    const generationAtStart = getSessionGeneration();
    const mode = getCurrentMode();
    if (mode?.activateProfileShortcut) {
      await mode.activateProfileShortcut(shortcutSlot);
      return;
    }
    if (mode) {
      showPageToast(t("Finish before switching"));
      return;
    }
    const operation = beginStartOperation();
    if (!operation) return;
    try {
      let profileKey = getChannelProfileKey();
      let waitingToast = null;
      if (!profileKey && isCandidatePage()) {
        waitingToast = showPageToast(t("Loading video…"), { duration: 0 });
        profileKey = await waitForProfileKey();
        if (tornDown || !isSessionActive() || getSessionGeneration() !== generationAtStart) {
          waitingToast.remove();
          return;
        }
        if (!profileKey) waitingToast.remove();
      }
      if (!profileKey) {
        showPageToast(t("Open a video first"));
        return;
      }

      if (!findMainVideo()) {
        waitingToast ??= showPageToast(t("Loading video…"), { duration: 0 });
        const video = await waitForMainVideo(profileKey);
        if (tornDown || !isSessionActive() || getSessionGeneration() !== generationAtStart || profileKey !== getChannelProfileKey()) {
          waitingToast.remove();
          return;
        }
        if (!video) {
          waitingToast.update(
            t("Play the video first"),
            "error"
          );
          return;
        }
      }
      waitingToast?.remove();

      await startSavedMode(profileKey, { shortcutSlot });
    } finally {
      endStartOperation(operation);
    }
  }

  stopAutoStart = globalThis.StreamCropAutoStart.create();
  stopPlayerButton = globalThis.StreamCropPlayerButton.create();
})();
