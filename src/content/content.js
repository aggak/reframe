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
    t, getChannelProfileKey, getProfileKeyChannel, showPageToast, getCurrentMode,
    setAutoStartSuppressedKey, beginStartOperation, endStartOperation, whenStartOperationEnds,
    startSavedMode, getMenuState, setIdleMenuState, isMenuOpen
  } = globalThis.StreamCropSession;
  const {
    findMainVideo, waitForMainVideo, waitForProfileKey, isCandidatePage
  } = globalThis.StreamCropVideo;

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return undefined;
    if (isRuntimeMessage(message, "open-crop")) {
      setAutoStartSuppressedKey(null);
      void openFromMenu({ fromPlayer: message.fromPlayer === true });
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
  });

  window.addEventListener("keydown", (event) => {
    if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.code !== "KeyR") return;
    event.preventDefault();
    void chrome.runtime.sendMessage({ type: "test-open-crop" });
  }, true);

  function startSelectionFromPlayer(profileKey) {
    const video = findMainVideo();
    if (!video || profileKey !== getChannelProfileKey()) return false;
    globalThis.StreamCropFrameEditor.start(video, { profileKey });
    return true;
  }

  function reportFromPlayer(state) {
    if (state.view !== "error" || isMenuOpen()) return;
    showPageToast(t(state.reason === "storage"
      ? "Reload the page to try loading your saved profiles again."
      : state.reason === "no-video" ? "Start the video before opening Reframe."
        : "Open a stream or video and wait for it to load."), { tone: "error" });
  }

  async function openFromMenu({ fromPlayer = false } = {}) {
    if (getCurrentMode()) {
      getCurrentMode().reveal?.();
      return;
    }
    let operation = beginStartOperation();
    if (!operation) {
      await whenStartOperationEnds();
      if (getCurrentMode()) {
        getCurrentMode().reveal?.();
        return;
      }
      if (getMenuState().view !== "closed") return;
      operation = beginStartOperation();
      if (!operation) return;
    }
    try {
      let profileKey = getChannelProfileKey();
      if (!profileKey && isCandidatePage()) {
        setIdleMenuState({ view: "starting", waitingForVideo: true });
        profileKey = await waitForProfileKey();
      }
      if (!profileKey) {
        setIdleMenuState({ view: "error", reason: isCandidatePage() ? "no-video" : "no-channel" });
        return;
      }
      setIdleMenuState({ view: "starting" });
      if (!findMainVideo()) {
        setIdleMenuState({ view: "starting", waitingForVideo: true });
        if (!await waitForMainVideo(profileKey)) {
          setIdleMenuState({ view: "error", reason: "no-video" });
          return;
        }
      }
      const outcome = await startSavedMode(profileKey, { reportStorageError: false });
      if (outcome === "started" || getCurrentMode()) return;
      if (outcome === "missing" && fromPlayer && !isMenuOpen() && startSelectionFromPlayer(profileKey)) return;
      setIdleMenuState(outcome === "missing"
        ? { view: "empty", channel: getProfileKeyChannel(profileKey) }
        : { view: "error", reason: outcome === "storage-error" ? "storage" : "no-video" });
    } finally {
      if (fromPlayer) reportFromPlayer(getMenuState());
      endStartOperation(operation);
    }
  }

  async function activateProfileShortcut(shortcutSlot) {
    const mode = getCurrentMode();
    if (mode?.activateProfileShortcut) {
      await mode.activateProfileShortcut(shortcutSlot);
      return;
    }
    if (mode) {
      showPageToast(t("Finish the current task before switching profiles."));
      return;
    }
    const operation = beginStartOperation();
    if (!operation) return;
    try {
      let profileKey = getChannelProfileKey();
      let waitingToast = null;
      if (!profileKey && isCandidatePage()) {
        waitingToast = showPageToast(t("Waiting for the video to load…"), { duration: 0 });
        profileKey = await waitForProfileKey();
        if (!profileKey) waitingToast.remove();
      }
      if (!profileKey) {
        showPageToast(t("Open a stream or video and wait for it to load."));
        return;
      }

      if (!findMainVideo()) {
        waitingToast ??= showPageToast(t("Waiting for the video to load…"), { duration: 0 });
        const video = await waitForMainVideo(profileKey);
        if (profileKey !== getChannelProfileKey()) {
          waitingToast.remove();
          return;
        }
        if (!video) {
          waitingToast.update(
            t("Start the video before opening Reframe."),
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

  globalThis.StreamCropAutoStart.create();
  globalThis.StreamCropPlayerButton.create();
})();
