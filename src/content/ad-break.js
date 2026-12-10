(() => {
  if (globalThis.StreamCropAdBreak) return;

  const SCAN_DELAY_MS = 150;
  const POLL_MS = 2000;

  function createInert() {
    return { refresh() {}, playing: false, destroy() {} };
  }

  function create({ onChange } = {}) {
    const site = globalThis.StreamCropSites.getCurrentSite();
    if (site.createAdBreakWatcher) return site.createAdBreakWatcher({ onChange });
    if (!site.adMarkers) return createInert();
    const { player: PLAYER, markers: AD_MARKERS, playerAttributes = null } = site.adMarkers;
    let destroyed = false;
    let playing = false;
    let player = null;
    let observer = null;
    let attributeObserver = null;
    let scanTimer = null;
    let pollTimer = null;

    function isRendered(node) {
      return Boolean(node?.isConnected && node.getClientRects().length);
    }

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
      attributeObserver?.disconnect();
      attributeObserver = null;
      player = next;
      if (!player) return;
      observer = new MutationObserver(scheduleScan);
      observer.observe(player, { childList: true, subtree: true });
      if (playerAttributes) {
        attributeObserver = new MutationObserver(scheduleScan);
        attributeObserver.observe(player, { attributes: true, attributeFilter: [...playerAttributes] });
      }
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

    pollTimer = setInterval(scan, POLL_MS);
    scan();

    return {
      refresh: scan,
      get playing() { return playing; },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        clearInterval(pollTimer);
        clearTimeout(scanTimer);
        observer?.disconnect();
        observer = null;
        attributeObserver?.disconnect();
        attributeObserver = null;
        player = null;
      }
    };
  }

  globalThis.StreamCropAdBreak = Object.freeze({ create });
})();
