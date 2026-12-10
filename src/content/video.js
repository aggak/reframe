(() => {
  if (globalThis.StreamCropVideo) return;
  const core = globalThis.StreamCropCore;
  const sites = globalThis.StreamCropSites;
  const site = sites.getCurrentSite();
  const getChannelProfileKey = () => site.getScope()?.key ?? null;
  const isCandidatePage = () => sites.isCandidatePage(site, location.href);

  function findMainVideo() {
    let mainVideo;
    let largestArea = 0;
    for (const video of document.querySelectorAll("video")) {
      const rect = video.getBoundingClientRect();
      const isSecondaryPlayer = site.isSecondaryVideo(video);
      const hasLoadedSource = video.readyState >= HTMLMediaElement.HAVE_METADATA
        && video.videoWidth > 0
        && video.videoHeight > 0;
      const intersectsViewport = rect.right > 0
        && rect.bottom > 0
        && rect.left < window.innerWidth
        && rect.top < window.innerHeight;
      const eligible = video.isConnected
        && !isSecondaryPlayer
        && hasLoadedSource
        && intersectsViewport
        && rect.width > 100
        && rect.height > 100;
      const area = rect.width * rect.height;
      if (eligible && area > largestArea) {
        mainVideo = video;
        largestArea = area;
      }
    }
    return mainVideo;
  }

  function nodeContainsVideo(node) {
    return node instanceof Element
      && (node.localName === "video" || Boolean(node.querySelector("video")));
  }

  function waitForMainVideo(profileKey, timeoutMs = 12000) {
    const immediateVideo = findMainVideo();
    if (immediateVideo) return Promise.resolve(immediateVideo);

    return new Promise((resolve) => {
      const events = core.createEventScope();
      let finished = false;
      let checkFrame = null;
      let timeout;
      const navigationApi = globalThis.navigation;

      function finish(video = null) {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        if (checkFrame !== null) cancelAnimationFrame(checkFrame);
        observer.disconnect();
        events.clear();
        resolve(video);
      }

      function check() {
        checkFrame = null;
        if (profileKey !== getChannelProfileKey()) {
          finish();
          return;
        }
        const video = findMainVideo();
        if (video) finish(video);
      }

      function scheduleCheck() {
        if (finished || checkFrame !== null) return;
        checkFrame = requestAnimationFrame(check);
      }

      const observer = new MutationObserver((records) => {
        if (records.some(({ addedNodes }) => [...addedNodes].some(nodeContainsVideo))) {
          scheduleCheck();
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      events.listen(navigationApi, "navigatesuccess", scheduleCheck);
      events.listen(window, "popstate", scheduleCheck);
      events.listen(document, "loadedmetadata", scheduleCheck, true);
      events.listen(document, "playing", scheduleCheck, true);
      timeout = setTimeout(() => finish(), timeoutMs);
      scheduleCheck();
    });
  }

  function createAutoReconnectMonitor({ video, profileKey, onReconnect, setSuspended, setOffChannel }) {
    const events = core.createEventScope();
    let stopped = false;
    let reconnecting = false;
    let checkTimer;
    let followUpTimer;
    let lastUrl = location.href;
    let lastProfileKey = profileKey;

    async function checkConnection() {
      if (stopped || reconnecting) return;

      const nextProfileKey = getChannelProfileKey();
      lastProfileKey = nextProfileKey;
      if (!nextProfileKey) {
        setOffChannel?.(true);
        if (isCandidatePage()) scheduleCheck(500, false);
        return;
      }
      setOffChannel?.(false);

      const nextVideo = findMainVideo();
      if (!nextVideo) {
        setSuspended?.(!video.isConnected || nextProfileKey !== profileKey);
        return;
      }

      const videoChanged = nextVideo !== video;
      const profileChanged = nextProfileKey !== profileKey;
      if (!videoChanged && !profileChanged) {
        setSuspended?.(false);
        return;
      }

      reconnecting = true;
      setSuspended?.(true);
      try {
        const reconnected = await onReconnect(nextVideo, nextProfileKey, { profileChanged, videoChanged });
        if (reconnected === false && !stopped) {
          reconnecting = false;
          scheduleCheck(180, false);
        }
      } catch (error) {
        console.error("Extension: automatic reconnection failed.", error);
        reconnecting = false;
        setSuspended?.(false);
        scheduleCheck(500, false);
      }
    }

    function scheduleCheck(delay = 120, withFollowUp = true) {
      if (stopped || reconnecting) return;
      clearTimeout(checkTimer);
      checkTimer = setTimeout(() => {
        checkTimer = undefined;
        void checkConnection();
      }, delay);
      if (withFollowUp) {
        clearTimeout(followUpTimer);
        followUpTimer = setTimeout(() => {
          followUpTimer = undefined;
          void checkConnection();
        }, 1200);
      }
    }

    function onNavigationChange() {
      lastUrl = location.href;
      scheduleCheck();
    }

    function onMediaReady(event) {
      if (event.target instanceof HTMLVideoElement) scheduleCheck(0, false);
    }

    function onViewportChange() {
      scheduleCheck(180);
    }

    function onMutations(records) {
      const urlChanged = location.href !== lastUrl;
      if (urlChanged) lastUrl = location.href;
      const nextProfileKey = getChannelProfileKey();
      const scopeChanged = nextProfileKey !== lastProfileKey;
      if (scopeChanged) lastProfileKey = nextProfileKey;
      const videoTreeChanged = records.some(({ addedNodes, removedNodes }) => (
        [...addedNodes, ...removedNodes].some(nodeContainsVideo)
      ));
      if (urlChanged || videoTreeChanged || scopeChanged) scheduleCheck();
    }

    const observer = new MutationObserver(onMutations);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href", "video-id"]
    });
    const navigationApi = globalThis.navigation;
    events.listen(navigationApi, "navigatesuccess", onNavigationChange);
    events.listen(window, "popstate", onNavigationChange);
    events.listen(window, "hashchange", onNavigationChange);
    events.listen(window, "resize", onViewportChange);
    events.listen(document, "loadedmetadata", onMediaReady, true);
    events.listen(video, "emptied", onNavigationChange);
    events.listen(video, "loadedmetadata", onNavigationChange);
    scheduleCheck(0, false);

    return () => {
      stopped = true;
      clearTimeout(checkTimer);
      clearTimeout(followUpTimer);
      observer.disconnect();
      events.clear();
    };
  }

  function waitForProfileKey(timeoutMs = 12000) {
    const immediateKey = getChannelProfileKey();
    if (immediateKey || !isCandidatePage()) return Promise.resolve(immediateKey);
    const startUrl = location.href;

    return new Promise((resolve) => {
      let finished = false;
      let checkFrame = null;
      let timeout;

      function finish(profileKey = null) {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        if (checkFrame !== null) cancelAnimationFrame(checkFrame);
        observer.disconnect();
        resolve(profileKey);
      }

      function check() {
        checkFrame = null;
        if (location.href !== startUrl) {
          finish(getChannelProfileKey());
          return;
        }
        const profileKey = getChannelProfileKey();
        if (profileKey) finish(profileKey);
      }

      const observer = new MutationObserver(() => {
        if (!finished && checkFrame === null) checkFrame = requestAnimationFrame(check);
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["href", "video-id"]
      });
      timeout = setTimeout(() => finish(), timeoutMs);
    });
  }

  function getVisibleVideoRect(video) {
    const box = video.getBoundingClientRect();
    const aspect = video.videoWidth && video.videoHeight
      ? video.videoWidth / video.videoHeight
      : box.width / box.height;

    let width = box.width;
    let height = width / aspect;

    if (height > box.height) {
      height = box.height;
      width = height * aspect;
    }

    return {
      left: box.left + (box.width - width) / 2,
      top: box.top + (box.height - height) / 2,
      width,
      height
    };
  }

  function drawCropFrame(targetCanvas, targetContext, video, crop) {
    if (!targetContext) return;
    const { width, height } = targetCanvas;
    targetContext.fillStyle = "black";
    targetContext.fillRect(0, 0, width, height);
    if (!crop || (video.readyState !== undefined && video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)) return;
    const videoWidth = video.videoWidth || video.width;
    const videoHeight = video.videoHeight || video.height;
    const sourceWidth = crop.width * videoWidth;
    const sourceHeight = crop.height * videoHeight;
    if (!sourceWidth || !sourceHeight) return;
    const fitScale = Math.min(width / sourceWidth, height / sourceHeight);
    const targetWidth = sourceWidth * fitScale;
    const targetHeight = sourceHeight * fitScale;
    try {
      targetContext.drawImage(
        video, crop.x * videoWidth, crop.y * videoHeight,
        sourceWidth, sourceHeight,
        (width - targetWidth) / 2, (height - targetHeight) / 2,
        targetWidth, targetHeight
      );
    } catch {
    }
  }

  function getVideoThumbnailLayout(video, thumbnail, bounds) {
    return core.getThumbnailLayout({ ...thumbnail,
      aspect: (video.videoWidth * (thumbnail.crop?.width ?? 1))
        / (video.videoHeight * (thumbnail.crop?.height ?? 1)) || 16 / 9
    }, bounds);
  }

  globalThis.StreamCropVideo = Object.freeze({
    getChannelProfileKey, isCandidatePage, waitForProfileKey,
    findMainVideo, waitForMainVideo, createAutoReconnectMonitor,
    getVisibleVideoRect, drawCropFrame, getVideoThumbnailLayout
  });
})();
