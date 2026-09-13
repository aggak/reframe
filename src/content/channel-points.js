(() => {
  if (globalThis.__streamCropChannelPointsLoaded || window.top !== window) return;
  const core = globalThis.StreamCropCore;
  if (!core || !globalThis.chrome?.storage?.local || !chrome.runtime?.id) return;
  globalThis.__streamCropChannelPointsLoaded = true;

  // Recognize explicit Twitch bonus markers only; unknown layouts must not trigger clicks.
  const BONUS_MARKERS = '.claimable-bonus__icon, [data-test-selector="claimable-bonus"]';
  const SUMMARY = '.community-points-summary, [data-test-selector="community-points-summary"]';
  const EXCLUDED = 'form, a, [role="dialog"], [data-a-target="chat-line-message"], '
    + '.chat-line__message, .chat-scrollable-area__message-container, #__stream_crop_root';
  const UNAVAILABLE = '[disabled], [aria-disabled="true"], [aria-busy="true"], '
    + '[hidden], [aria-hidden="true"], [inert]';
  const POLL_MS = 5000;
  const COOLDOWN_MS = 60000;
  let enabled = false;
  let suspended = false;
  let revision = 0;
  let preferenceRevision = 0;
  let channel = currentChannel();
  let route = location.pathname;
  let scanTimer = null;
  let pollTimer = null;
  let summary = null;
  let observer = null;
  let pending = false;
  let navigating = false;
  let knownButtons = [];
  let departingButtons = [];
  let handled = new WeakSet();
  const stale = new WeakSet();
  let lastAttemptAt = -Infinity;
  let absentSince = null;

  function currentChannel() {
    return core.getPointsChannelFromUrl(location.href);
  }

  function candidateButtons() {
    const buttons = new Set();
    for (const marker of document.querySelectorAll(BONUS_MARKERS)) {
      if (marker.closest(EXCLUDED) || marker.closest('[hidden], [inert]') || !isRendered(marker)) continue;
      const parentButton = marker.closest('button');
      if (parentButton) buttons.add(parentButton);
      else {
        const children = marker.querySelectorAll('button');
        if (children.length === 1) buttons.add(children[0]);
      }
    }
    return [...buttons];
  }

  function isAvailable(button) {
    if (!(button instanceof HTMLButtonElement) || !button.isConnected || button.disabled
        || button.form || button.closest(EXCLUDED) || button.closest(UNAVAILABLE)) return false;
    return isRendered(button, true);
  }

  function isRendered(node, checkPointerEvents = false) {
    if (!node.isConnected || !node.getClientRects().length) return false;
    // Check ancestor visibility too; hidden bonuses can retain a layout box.
    for (let element = node; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'
          || style.opacity === '0' || (checkPointerEvents && style.pointerEvents === 'none')) return false;
    }
    return true;
  }

  function refreshRoute() {
    if (route === location.pathname) return;
    revision += 1;
    // React can retain the old channel's bonus during SPA navigation.
    for (const button of [...knownButtons, ...departingButtons]) stale.add(button);
    knownButtons = [];
    departingButtons = [];
    route = location.pathname;
    channel = currentChannel();
    preferenceRevision += 1;
    setEnabled(false);
    void readPreference();
    absentSince = null;
    lastAttemptAt = -Infinity;
    handled = new WeakSet();
    disconnectSummary();
  }

  function disconnectSummary() {
    observer?.disconnect();
    observer = null;
    summary = null;
  }

  function observeSummary() {
    const next = document.querySelector(SUMMARY);
    if (next === summary) return;
    disconnectSummary();
    if (!next) return;
    summary = next;
    observer = new MutationObserver(scheduleScan);
    observer.observe(summary, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'aria-disabled', 'aria-busy', 'hidden', 'aria-hidden', 'inert', 'class', 'style']
    });
  }

  function scheduleScan() {
    if (!enabled || suspended || scanTimer !== null) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 200);
  }

  function scan() {
    if (suspended || navigating) return;
    refreshRoute();
    if (!enabled) return;
    if (!chrome.runtime?.id) {
      setEnabled(false);
      return;
    }
    if (!channel) {
      disconnectSummary();
      return;
    }
    observeSummary();
    knownButtons = candidateButtons();
    const available = knownButtons.filter(isAvailable);
    const now = Date.now();
    if (!available.length) {
      absentSince ??= now;
      // Require absence and cooldown before retrying a reused button.
      if (now - absentSince >= POLL_MS && now - lastAttemptAt >= COOLDOWN_MS) {
        handled = new WeakSet();
      }
      return;
    }
    absentSince = null;
    if (pending || available.length !== 1 || now - lastAttemptAt < COOLDOWN_MS) return;
    const button = available[0];
    if (handled.has(button) || stale.has(button)) return;
    void attempt(button, channel, revision);
  }

  async function attempt(button, requestedChannel, requestedRevision) {
    pending = true;
    try {
      const permission = await chrome.runtime.sendMessage({
        type: 'authorize-channel-points-claim', channel: requestedChannel
      });
      if (permission?.ok !== true) return;
      // Discard stale channel replies before touching the destination page.
      if (requestedRevision !== revision || currentChannel() !== requestedChannel
          || !enabled || suspended) return;
      const readRevision = preferenceRevision;
      const key = core.CHANNEL_POINTS_AUTO_CLAIM_KEY;
      const stored = await chrome.storage.local.get(key);
      if (stored[key] !== true) {
        if (readRevision === preferenceRevision) setEnabled(false);
        return;
      }
      // Recheck lifecycle and preferences after each async boundary.
      if (readRevision !== preferenceRevision || requestedRevision !== revision
          || !enabled || suspended || currentChannel() !== requestedChannel
          || !isAvailable(button) || handled.has(button) || stale.has(button)) return;
      const available = candidateButtons().filter(isAvailable);
      if (available.length !== 1 || available[0] !== button) return;
      handled.add(button);
      lastAttemptAt = Date.now();
      button.click();
      // A click is only an attempt; do not infer or record earned points.
    } catch {
      // A failed storage read or invalidated extension context must fail closed.
      if (requestedRevision === revision) setEnabled(false);
    } finally {
      pending = false;
    }
  }

  function stop() {
    revision += 1;
    clearTimeout(scanTimer);
    clearInterval(pollTimer);
    scanTimer = null;
    pollTimer = null;
    disconnectSummary();
  }

  function start() {
    if (suspended || pollTimer !== null) return;
    pollTimer = setInterval(scan, POLL_MS);
    scheduleScan();
  }

  function setEnabled(value) {
    const next = value === true;
    if (enabled === next) {
      start();
      return;
    }
    enabled = next;
    stop();
    start();
  }

  async function readPreference() {
    const readRevision = preferenceRevision;
    const key = core.CHANNEL_POINTS_AUTO_CLAIM_KEY;
    try {
      const stored = await chrome.storage.local.get(key);
      if (readRevision === preferenceRevision) setEnabled(stored[key] === true);
    } catch {
      if (readRevision === preferenceRevision) setEnabled(false);
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    refreshRoute();
    const key = core.CHANNEL_POINTS_AUTO_CLAIM_KEY;
    if (!Object.hasOwn(changes, key)) return;
    preferenceRevision += 1;
    setEnabled(changes[key].newValue === true);
  });
  window.addEventListener('pagehide', () => {
    suspended = true;
    stop();
  });
  window.addEventListener('pageshow', () => {
    suspended = false;
    navigating = false;
    departingButtons = [];
    void readPreference();
    start();
  });
  function onNavigation() {
    refreshRoute();
    scheduleScan();
  }
  window.addEventListener('popstate', onNavigation);
  window.addEventListener('hashchange', onNavigation);
  window.navigation?.addEventListener('navigate', (event) => {
    if (!event.destination?.url
        || new URL(event.destination.url).pathname === location.pathname) return;
    revision += 1;
    navigating = true;
    departingButtons = candidateButtons();
  });
  window.navigation?.addEventListener('navigatesuccess', () => {
    navigating = false;
    onNavigation();
  });
  window.navigation?.addEventListener('navigateerror', () => {
    navigating = false;
    departingButtons = [];
    scheduleScan();
  });
  document.addEventListener('visibilitychange', scheduleScan);
  void readPreference();
})();
