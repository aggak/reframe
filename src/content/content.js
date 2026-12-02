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
    t, getChannelProfileKey, showPageToast, getCurrentMode, setAutoStartSuppressedKey,
    beginStartOperation, endStartOperation, startSavedMode
  } = globalThis.StreamCropSession;
  const { findMainVideo, waitForMainVideo } = globalThis.StreamCropVideo;
  const PROFILE_MANAGEMENT_MESSAGES = new Set([
    "get-profile-state",
    "select-frame",
    "select-profile",
    "create-profile",
    "rename-profile",
    "delete-profile",
    "set-auto-start"
  ]);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return undefined;
    if (isRuntimeMessage(message, "open-crop")) {
      setAutoStartSuppressedKey(null);
      void activate({ expandMenu: true });
      return undefined;
    }
    if (
      isRuntimeMessage(message, "activate-profile-shortcut")
      && Number.isInteger(message.shortcutSlot)
      && message.shortcutSlot >= 1
      && message.shortcutSlot <= MAX_PROFILES_PER_CHANNEL
    ) {
      setAutoStartSuppressedKey(null);
      void activate({ shortcutSlot: message.shortcutSlot });
      return undefined;
    }
    if (!PROFILE_MANAGEMENT_MESSAGES.has(message?.type)) return undefined;
    void respondToProfileRequest(message, sendResponse);
    return true;
  });

  async function respondToProfileRequest(message, sendResponse) {
    try {
      const result = await getCurrentMode()?.manageProfiles(message);
      sendResponse(result ?? { ok: false, reason: "not-ready" });
    } catch {
      sendResponse({ ok: false, reason: "unavailable" });
    }
  }

  async function activate({ shortcutSlot = null, expandMenu = true } = {}) {
    const mode = getCurrentMode();
    if (shortcutSlot !== null && mode?.activateProfileShortcut) {
      await mode.activateProfileShortcut(shortcutSlot);
      return;
    }
    if (mode) {
      if (shortcutSlot === null) {
        mode.reveal({ expandMenu });
      } else {
        showPageToast(t("Finish the current task before switching profiles."));
      }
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

      let video = findMainVideo();
      if (!video) {
        const waitingToast = showPageToast(t("Waiting for the Twitch video to load…"), { duration: 0 });
        video = await waitForMainVideo(profileKey);
        if (!video) {
          waitingToast.update(
            t("Start the Twitch stream before opening Reframe."),
            "error"
          );
          return;
        }
        waitingToast.remove();
      }

      const startedSavedMode = await startSavedMode(profileKey, {
        openWhenMissing: shortcutSlot === null,
        shortcutSlot,
        expandMenu
      });
      if (startedSavedMode && shortcutSlot === null) getCurrentMode()?.reveal({ expandMenu });
    } finally {
      endStartOperation(operation);
    }
  }

  globalThis.StreamCropAutoStart.create();
})();
