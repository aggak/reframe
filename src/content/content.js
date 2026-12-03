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
    startSavedMode, getMenuState, setIdleMenuState
  } = globalThis.StreamCropSession;
  const { findMainVideo, waitForMainVideo } = globalThis.StreamCropVideo;

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id) return undefined;
    if (isRuntimeMessage(message, "open-crop")) {
      setAutoStartSuppressedKey(null);
      void openFromMenu();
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

  async function openFromMenu() {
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
      const profileKey = getChannelProfileKey();
      if (!profileKey) {
        setIdleMenuState({ view: "error", reason: "no-channel" });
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
      setIdleMenuState(outcome === "missing"
        ? { view: "empty", channel: getProfileKeyChannel(profileKey) }
        : { view: "error", reason: outcome === "storage-error" ? "storage" : "no-video" });
    } finally {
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
      const profileKey = getChannelProfileKey();
      if (!profileKey) {
        showPageToast(t("Open a Twitch stream and wait for the video to load."));
        return;
      }

      if (!findMainVideo()) {
        const waitingToast = showPageToast(t("Waiting for the Twitch video to load…"), { duration: 0 });
        const video = await waitForMainVideo(profileKey);
        if (profileKey !== getChannelProfileKey()) {
          waitingToast.remove();
          return;
        }
        if (!video) {
          waitingToast.update(
            t("Start the Twitch stream before opening Reframe."),
            "error"
          );
          return;
        }
        waitingToast.remove();
      }

      await startSavedMode(profileKey, { shortcutSlot });
    } finally {
      endStartOperation(operation);
    }
  }

  globalThis.StreamCropAutoStart.create();
})();
