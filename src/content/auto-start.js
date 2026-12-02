(() => {
  if (globalThis.StreamCropAutoStart || !globalThis.StreamCropSession) return;

  const {
    getChannelProfileKey, getCurrentMode, getAutoStartSuppressedKey, setAutoStartSuppressedKey,
    isStarting, beginStartOperation, endStartOperation, loadProfileStore,
    startModeFromProfileStore, invalidateStaleEmptyMenu
  } = globalThis.StreamCropSession;
  const { findMainVideo } = globalThis.StreamCropVideo;

  function createAutoStartMonitor() {
    let checkTimer;
    let followUpTimer;
    let checkInProgress = false;

    async function checkAutoStart() {
      checkTimer = undefined;
      if (getCurrentMode() || isStarting() || checkInProgress) return;
      let operation = null;

      const profileKey = getChannelProfileKey();
      if (getAutoStartSuppressedKey() && profileKey !== getAutoStartSuppressedKey()) {
        setAutoStartSuppressedKey(null);
      }
      if (!profileKey || profileKey === getAutoStartSuppressedKey()) return;

      const video = findMainVideo();
      if (!video) return;

      checkInProgress = true;
      try {
        const result = await loadProfileStore(profileKey);
        if (!result.ok) return;
        const profileStore = result.store;
        if (
          getCurrentMode()
          || isStarting()
          || !video.isConnected
          || profileKey !== getChannelProfileKey()
          || !profileStore?.autoStart
        ) {
          return;
        }

        operation = beginStartOperation();
        if (!operation) return;
        startModeFromProfileStore(video, profileKey, profileStore);
      } catch (error) {
        console.error("Extension: automatic start failed.", error);
      } finally {
        if (operation) endStartOperation(operation);
        checkInProgress = false;
      }
    }

    function scheduleCheck(delay = 120, withFollowUp = true) {
      if (getCurrentMode() || isStarting() || checkInProgress) return;
      clearTimeout(checkTimer);
      checkTimer = setTimeout(checkAutoStart, delay);
      if (withFollowUp) {
        clearTimeout(followUpTimer);
        followUpTimer = setTimeout(checkAutoStart, 1200);
      }
    }

    function onNavigationChange() {
      invalidateStaleEmptyMenu();
      scheduleCheck();
    }

    function onMediaReady(event) {
      if (event.target instanceof HTMLVideoElement) scheduleCheck();
    }

    const navigationApi = globalThis.navigation;
    navigationApi?.addEventListener("navigatesuccess", onNavigationChange);
    window.addEventListener("popstate", onNavigationChange);
    window.addEventListener("hashchange", onNavigationChange);
    document.addEventListener("loadedmetadata", onMediaReady, true);
    document.addEventListener("playing", onMediaReady, true);
    scheduleCheck(0, false);
  }

  globalThis.StreamCropAutoStart = Object.freeze({ create: createAutoStartMonitor });
})();
