(() => {
  if (globalThis.StreamCropAdBreak) return;

  // Twitch mounts these only while a full-size video ad plays and removes them as soon as
  // the stream picture returns.
  const AD_MARKERS = '[data-a-target="video-ad-countdown"], [data-a-target="video-ad-label"]';
  const PLAYER = '[data-a-target="video-player"]';
  const SCAN_DELAY_MS = 150;
  const POLL_MS = 2000;

  function create({ onChange } = {}) {
    let destroyed = false;
    let playing = false;
    let player = null;
    let observer = null;
    let scanTimer = null;
    let pollTimer = null;

    function isRendered(node) {
      return Boolean(node?.isConnected && node.getClientRects().length);
    }

    // Ignore markers our own overlay may contain so the watcher cannot feed itself.
    function adPlaying() {
      for (const marker of document.querySelectorAll(AD_MARKERS)) {
        if (!marker.closest("#__stream_crop_root") && isRendered(marker)) return true;
      }
      return false;
    }

    function observePlayer() {
      const next = document.querySelector(PLAYER);
      if (next === player) return;
      observer?.disconnect();
      observer = null;
      player = next;
      if (!player) return;
      observer = new MutationObserver(scheduleScan);
      observer.observe(player, { childList: true, subtree: true });
    }

    function scheduleScan() {
      if (destroyed || scanTimer !== null) return;
      scanTimer = setTimeout(() => {
        scanTimer = null;
        scan();
      }, SCAN_DELAY_MS);
    }

    function scan() {
      if (destroyed) return;
      observePlayer();
      const next = adPlaying();
      if (next === playing) return;
      playing = next;
      onChange?.(playing);
    }

    // The player subtree covers the ad UI, but keep a slow poll for SPA swaps that
    // replace the container, including channel navigation, between mutations.
    pollTimer = setInterval(scan, POLL_MS);
    scan();

    return {
      get playing() { return playing; },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        clearInterval(pollTimer);
        clearTimeout(scanTimer);
        observer?.disconnect();
        observer = null;
        player = null;
      }
    };
  }

  globalThis.StreamCropAdBreak = Object.freeze({ create });
})();
