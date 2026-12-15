(() => {
  if (globalThis.StreamCropPlayerMenu || !globalThis.StreamCropSession) return;

  const MENU_ID = "reframe-player-menu";
  const DEFAULT_WIDTH = 312;
  const DEFAULT_HEIGHT = 208;
  const MIN_HEIGHT = 120;
  const MIN_WIDTH = 200;
  const EDGE_PX = 8;
  const REVEAL_FALLBACK_MS = 1000;
  const KEEP_AWAKE_MS = 1000;
  const CLOSE_FADE_MS = 100;
  const WAKE_RELEASE_MS = 150;
  const HOLDS_CONTROLS_ATTRIBUTE = "data-stream-crop-holds-controls";
  const DEFAULT_BEHAVIOR = Object.freeze({ gap: 10, rightInset: null, holdsControls: false,
    keepsAwakeOnHover: false, keepsAwakeWhileOpen: false, fadesOut: false, wakesControlsOnClose: false });
  const BEHAVIORS = Object.freeze({
    twitch: Object.freeze({ ...DEFAULT_BEHAVIOR, gap: 4.75, holdsControls: true, keepsAwakeWhileOpen: true, wakesControlsOnClose: true }),
    youtube: Object.freeze({ ...DEFAULT_BEHAVIOR, gap: 14, rightInset: 12, holdsControls: true,
      fadesOut: true }),
    kick: Object.freeze({ ...DEFAULT_BEHAVIOR, gap: 4.75, keepsAwakeOnHover: true })
  });
  const core = globalThis.StreamCropCore;
  const { t, resolvedUILanguage } = globalThis.StreamCropSession;
  const { findMainVideo } = globalThis.StreamCropVideo;
  const { getOverlayHost } = globalThis.StreamCropUI;
  const site = globalThis.StreamCropSites.getCurrentSite();
  const behavior = BEHAVIORS[site.id] ?? DEFAULT_BEHAVIOR;
  const MENU_URL = chrome.runtime.getURL("src/popup/popup.html?embedded=1");

  function getPlayerContainer(button) {
    const fullscreen = document.fullscreenElement;
    if (fullscreen instanceof HTMLElement && !(fullscreen instanceof HTMLMediaElement)
      && !(fullscreen instanceof HTMLIFrameElement) && (!button || fullscreen.contains(button))) {
      return fullscreen;
    }
    const selector = site.playerButton?.container;
    if (selector && button) {
      const matched = button.closest(selector);
      if (matched instanceof HTMLElement) return matched;
    }
    const video = findMainVideo();
    if (video && button) {
      for (let node = button.parentElement;
        node instanceof HTMLElement && node !== document.body && node !== document.documentElement;
        node = node.parentElement) {
        if (node.contains(video)) return node;
      }
    }
    return getOverlayHost();
  }

  function isExternalMenuPort(port) {
    if (port.name !== core.MENU_PORT_NAME || port.sender?.id !== chrome.runtime.id) return false;
    if (typeof port.sender?.url !== "string") return true;
    try {
      return new URL(port.sender.url).searchParams.get("embedded") !== "1";
    } catch {
      return true;
    }
  }

  function create({ getButton }) {
    const events = core.createEventScope();
    let panel = null;
    let frame = null;
    let height = DEFAULT_HEIGHT;
    let resizeObserver = null;
    let revealed = false;
    let revealTimer = null;
    let keepAwakeTimer = null;
    let heldContainer = null;
    let releaseTimer = null;
    let fading = null;

    function getActionButton() {
      const element = getButton();
      if (!element?.isConnected) return null;
      return element.matches("button") ? element : element.querySelector("button");
    }

    function syncButtonState() {
      const button = getActionButton();
      if (!button) return;
      const open = Boolean(panel);
      button.setAttribute("aria-expanded", String(open));
      if (open) button.setAttribute("aria-controls", MENU_ID);
      else button.removeAttribute("aria-controls");
    }

    function getVisibleBounds() {
      const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      const container = panel?.parentElement;
      if (!container || container === document.body || container === document.documentElement) return viewport;
      const rect = container.getBoundingClientRect();
      const bounds = {
        left: Math.max(viewport.left, rect.left),
        top: Math.max(viewport.top, rect.top),
        right: Math.min(viewport.right, rect.right),
        bottom: Math.min(viewport.bottom, rect.bottom)
      };
      if (bounds.right <= bounds.left || bounds.bottom <= bounds.top) return viewport;
      return bounds;
    }

    function place() {
      if (!panel?.isConnected) return;
      const anchor = getActionButton() ?? getButton();
      if (!anchor?.isConnected) return;
      const rect = anchor.getBoundingClientRect();
      const bounds = getVisibleBounds();
      const boundsWidth = bounds.right - bounds.left;
      const boundsHeight = bounds.bottom - bounds.top;
      const edgeX = Math.min(EDGE_PX, Math.max(0, (boundsWidth - MIN_WIDTH) / 2));
      const edgeY = Math.min(EDGE_PX, Math.max(0, (boundsHeight - MIN_HEIGHT) / 2));
      const clampedWidth = Math.min(DEFAULT_WIDTH, boundsWidth - edgeX * 2);
      const gap = behavior.gap;
      const spaceAbove = rect.top - gap - bounds.top - edgeY;
      const spaceBelow = bounds.bottom - rect.bottom - gap - edgeY;
      const above = spaceAbove >= MIN_HEIGHT || spaceAbove >= spaceBelow;
      const maxHeight = boundsHeight - edgeY * 2;
      const availableHeight = Math.min(maxHeight, Math.max(MIN_HEIGHT, above ? spaceAbove : spaceBelow));
      const clampedHeight = Math.min(height, availableHeight);
      const right = behavior.rightInset === null ? rect.right : bounds.right - behavior.rightInset;
      const left = Math.max(bounds.left + edgeX,
        Math.min(right - clampedWidth, bounds.right - clampedWidth - edgeX));
      const preferredTop = above ? rect.top - gap - clampedHeight : rect.bottom + gap;
      const top = Math.max(bounds.top + edgeY, Math.min(preferredTop, bounds.bottom - clampedHeight - edgeY));

      panel.style.setProperty("width", `${clampedWidth}px`, "important");
      panel.style.setProperty("height", `${clampedHeight}px`, "important");
      panel.style.setProperty("bottom", "auto", "important");
      panel.style.setProperty("left", `${left}px`, "important");
      panel.style.setProperty("top", `${top}px`, "important");
      const placed = panel.getBoundingClientRect();
      const own = getComputedStyle(panel).transform;
      const shift = own && own !== "none" ? new DOMMatrixReadOnly(own) : null;
      const offsetLeft = placed.left - (shift?.m41 ?? 0) - left;
      const offsetTop = placed.top - (shift?.m42 ?? 0) - top;
      if (Math.abs(offsetLeft) >= 0.5) panel.style.setProperty("left", `${left - offsetLeft}px`, "important");
      if (Math.abs(offsetTop) >= 0.5) panel.style.setProperty("top", `${top - offsetTop}px`, "important");
    }

    function reveal() {
      if (!panel || revealed) return;
      revealed = true;
      if (revealTimer !== null) clearTimeout(revealTimer);
      revealTimer = null;
      panel.removeAttribute("data-stream-crop-player-menu-loading");
      place();
    }

    function getPlayer() {
      const container = panel?.parentElement;
      if (!container || container === document.body || container === document.documentElement) return null;
      return container;
    }

    function holdControls() {
      releaseControls();
      heldContainer = getPlayer();
      heldContainer?.setAttribute(HOLDS_CONTROLS_ATTRIBUTE, "");
    }

    function releaseControls() {
      clearTimeout(releaseTimer);
      releaseTimer = null;
      heldContainer?.removeAttribute(HOLDS_CONTROLS_ATTRIBUTE);
      heldContainer = null;
    }

    function wakeControlsThenRelease() {
      if (!heldContainer) return;
      nudgePlayer();
      releaseTimer = setTimeout(releaseControls, WAKE_RELEASE_MS);
    }

    function nudgePlayer() {
      const video = getPlayer()?.querySelector("video");
      if (!video) return;
      const rect = video.getBoundingClientRect();
      video.dispatchEvent(new MouseEvent("mousemove", {
        bubbles: true,
        composed: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        view: window
      }));
    }

    function onPagePointerMove(event) {
      if (keepAwakeTimer === null || !event.isTrusted) return;
      if (event.target instanceof Node && panel?.contains(event.target)) return;
      stopKeepingAwake();
    }

    function startKeepingAwake() {
      if (keepAwakeTimer !== null) return;
      nudgePlayer();
      keepAwakeTimer = setInterval(nudgePlayer, KEEP_AWAKE_MS);
    }

    function stopKeepingAwake() {
      clearInterval(keepAwakeTimer);
      keepAwakeTimer = null;
    }

    function removeFading() {
      if (!fading) return;
      clearTimeout(fading.timer);
      fading.element.remove();
      fading = null;
    }

    function fadeOut(element) {
      removeFading();
      if (!behavior.fadesOut || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        element.remove();
        return;
      }
      element.dataset.streamCropPlayerMenuClosing = "true";
      fading = { element, timer: setTimeout(removeFading, CLOSE_FADE_MS) };
    }

    function onWindowMessage(event) {
      if (!panel || !frame || event.source !== frame.contentWindow) return;
      if (typeof event.origin !== "string" || !event.origin.startsWith("chrome-extension://")) return;
      const data = event.data;
      if (!data || typeof data !== "object" || data.source !== core.PLAYER_MENU_CHANNEL) return;
      if (data.type === "resize" || data.type === "ready") {
        if (Number.isFinite(data.height) && data.height > 0) {
          height = Math.ceil(data.height);
          place();
        }
        if (data.type === "ready") reveal();
      } else if (data.type === "pointer") {
        if (!behavior.keepsAwakeOnHover) return;
        if (data.inside === true) startKeepingAwake();
        else stopKeepingAwake();
      } else if (data.type === "blur") {
        closeIfFocusMovedToOutsideFrame();
      } else if (data.type === "close") {
        close({ restoreFocus: data.restoreFocus === true ? true : undefined });
      }
    }

    function onPointerDown(event) {
      if (!panel) return;
      const target = event.target;
      if (target instanceof Node && (panel.contains(target) || getButton()?.contains(target))) return;
      const hadFocus = panel.contains(document.activeElement);
      close({ restoreFocus: false });
      if (hadFocus) setTimeout(focusButtonIfFocusLost);
    }

    function closeIfFocusMovedToOutsideFrame() {
      if (!panel) return;
      const active = document.activeElement;
      if (!(active instanceof HTMLIFrameElement) || active === frame) return;
      if (getPlayer()?.contains(active)) return;
      close({ restoreFocus: false });
    }

    function focusButtonIfFocusLost() {
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) return;
      getActionButton()?.focus({ preventScroll: true });
    }

    function onKeyDown(event) {
      if (!panel || event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close({ restoreFocus: true });
    }

    function onConnect(port) {
      if (panel && isExternalMenuPort(port)) close({ restoreFocus: false });
    }

    function close({ restoreFocus } = {}) {
      if (!panel) return;
      const shouldRestoreFocus = restoreFocus ?? panel.contains(document.activeElement);
      if (revealTimer !== null) clearTimeout(revealTimer);
      revealTimer = null;
      revealed = false;
      stopKeepingAwake();
      if (behavior.wakesControlsOnClose) wakeControlsThenRelease();
      else releaseControls();
      events.clear();
      resizeObserver?.disconnect();
      resizeObserver = null;
      chrome.runtime.onConnect.removeListener(onConnect);
      fadeOut(panel);
      panel = null;
      frame = null;
      syncButtonState();
      if (shouldRestoreFocus) getActionButton()?.focus({ preventScroll: true });
    }

    function open() {
      if (panel) return;
      const anchor = getActionButton() ?? getButton();
      if (!anchor) return;
      removeFading();
      height = DEFAULT_HEIGHT;
      revealed = false;
      panel = document.createElement("div");
      panel.id = MENU_ID;
      panel.dataset.streamCropPlayerMenu = "";
      panel.dataset.streamCropPlayerMenuLoading = "true";
      if (site.id && BEHAVIORS[site.id]) panel.dataset.streamCropPlayerMenuMotion = site.id;
      panel.lang = resolvedUILanguage;
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", t("Reframe"));

      frame = document.createElement("iframe");
      frame.dataset.streamCropPlayerMenuFrame = "";
      frame.title = t("Reframe");
      frame.src = `${MENU_URL}&keyboard=${anchor.matches(":focus-visible") ? "1" : "0"}`;

      panel.append(frame);
      getPlayerContainer(anchor).append(panel);
      place();
      revealTimer = setTimeout(reveal, REVEAL_FALLBACK_MS);
      if (behavior.holdsControls) holdControls();
      if (behavior.keepsAwakeWhileOpen) startKeepingAwake();

      events.listen(window, "message", onWindowMessage);
      events.listen(document, "pointerdown", onPointerDown, true);
      events.listen(document, "keydown", onKeyDown, true);
      events.listen(window, "blur", closeIfFocusMovedToOutsideFrame);
      if (behavior.keepsAwakeOnHover) events.listen(document, "pointermove", onPagePointerMove, { capture: true, passive: true });
      events.listen(window, "resize", place);
      events.listen(window, "scroll", place, { capture: true, passive: true });
      events.listen(document, "fullscreenchange", onFullscreenChange);
      if (typeof ResizeObserver === "function") {
        resizeObserver = new ResizeObserver(place);
        resizeObserver.observe(panel.parentElement);
        resizeObserver.observe(anchor);
      }
      chrome.runtime.onConnect.addListener(onConnect);
      syncButtonState();
    }

    function onFullscreenChange() {
      if (!panel) return;
      const fullscreen = document.fullscreenElement;
      if (fullscreen && !fullscreen.contains(panel)) {
        const anchor = getActionButton();
        close({ restoreFocus: Boolean(anchor && fullscreen.contains(anchor)) && panel.contains(document.activeElement) });
        return;
      }
      place();
    }

    function toggle() {
      if (panel) close({ restoreFocus: true });
      else open();
    }

    function destroy() {
      close({ restoreFocus: false });
      removeFading();
      releaseControls();
    }

    return {
      close,
      destroy,
      toggle,
      isOpen: () => Boolean(panel),
      syncButtonState
    };
  }

  globalThis.StreamCropPlayerMenu = Object.freeze({ create });
})();
