(() => {
  if (globalThis.StreamCropAutoStart || !globalThis.StreamCropSession) return;

  const {
    getChannelProfileKey, getCurrentMode, getAutoStartSuppressedKey, setAutoStartSuppressedKey,
    isStarting, beginStartOperation, endStartOperation, loadProfileStore,
    startModeFromProfileStore, invalidateStaleEmptyMenu
  } = globalThis.StreamCropSession;
  const { findMainVideo, isCandidatePage } = globalThis.StreamCropVideo;
  const SCOPE_RETRY_MS = 500;
  const SCOPE_RETRIES = 24;

  function createAutoStartMonitor() {
    let checkTimer;
    let followUpTimer;
    let checkInProgress = false;
    let recheckPending = false;
    let destroyed = false;
    let scopeRetries = SCOPE_RETRIES;

    async function checkAutoStart() {
      checkTimer = undefined;
      if (destroyed || getCurrentMode() || isStarting()) return;
      if (checkInProgress) return;
      let operation = null;

      const profileKey = getChannelProfileKey();
      const suppressedKey = getAutoStartSuppressedKey();
      if (suppressedKey && profileKey && profileKey !== suppressedKey) {
        setAutoStartSuppressedKey(null);
      }
      if (!profileKey && isCandidatePage() && scopeRetries > 0) {
        scopeRetries -= 1;
        scheduleCheck(SCOPE_RETRY_MS, false);
      }
      if (!profileKey || profileKey === getAutoStartSuppressedKey()) return;

      const video = findMainVideo();
      if (!video) return;

      checkInProgress = true;
      try {
        const result = await loadProfileStore(profileKey);
        if (destroyed || !result.ok) return;
        const profileStore = result.store;
        if (
          destroyed
          || getCurrentMode()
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
        if (recheckPending) {
          recheckPending = false;
          if (!destroyed && !getCurrentMode() && !isStarting()) scheduleCheck();
        }
      }
    }

    function scheduleCheck(delay = 120, withFollowUp = true) {
      if (checkInProgress) {
        recheckPending = true;
        return;
      }
      if (destroyed || getCurrentMode() || isStarting()) return;
      clearTimeout(checkTimer);
      checkTimer = setTimeout(checkAutoStart, delay);
      if (withFollowUp) {
        clearTimeout(followUpTimer);
        followUpTimer = setTimeout(checkAutoStart, 1200);
      }
    }

    function onNavigationChange() {
      if (destroyed) return;
      scopeRetries = SCOPE_RETRIES;
      invalidateStaleEmptyMenu();
      scheduleCheck();
    }

    function onMediaReady(event) {
      if (!destroyed && event.target instanceof HTMLVideoElement) scheduleCheck();
    }

    const navigationApi = globalThis.navigation;
    navigationApi?.addEventListener("navigatesuccess", onNavigationChange);
    window.addEventListener("popstate", onNavigationChange);
    window.addEventListener("hashchange", onNavigationChange);
    document.addEventListener("loadedmetadata", onMediaReady, true);
    document.addEventListener("playing", onMediaReady, true);
    scheduleCheck(0, false);

    return function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(checkTimer);
      clearTimeout(followUpTimer);
      checkTimer = undefined;
      followUpTimer = undefined;
      navigationApi?.removeEventListener("navigatesuccess", onNavigationChange);
      window.removeEventListener("popstate", onNavigationChange);
      window.removeEventListener("hashchange", onNavigationChange);
      document.removeEventListener("loadedmetadata", onMediaReady, true);
      document.removeEventListener("playing", onMediaReady, true);
    };
  }

  globalThis.StreamCropAutoStart = Object.freeze({ create: createAutoStartMonitor });
})();
