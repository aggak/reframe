(() => {
  if (globalThis.StreamCropPlayerMenu || !globalThis.StreamCropSession) return;

  const MENU_ID = "reframe-player-menu";
  const DEFAULT_WIDTH = 360;
  const DEFAULT_HEIGHT = 208;
  const MIN_HEIGHT = 120;
  const MIN_WIDTH = 200;
  const GAP_PX = 10;
  const EDGE_PX = 8;
  const core = globalThis.StreamCropCore;
  const { t, resolvedUILanguage } = globalThis.StreamCropSession;
  const { findMainVideo } = globalThis.StreamCropVideo;
  const { getOverlayHost } = globalThis.StreamCropUI;
  const site = globalThis.StreamCropSites.getCurrentSite();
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
      const spaceAbove = rect.top - GAP_PX - bounds.top - edgeY;
      const spaceBelow = bounds.bottom - rect.bottom - GAP_PX - edgeY;
      const above = spaceAbove >= MIN_HEIGHT || spaceAbove >= spaceBelow;
      const maxHeight = boundsHeight - edgeY * 2;
      const availableHeight = Math.min(maxHeight, Math.max(MIN_HEIGHT, above ? spaceAbove : spaceBelow));
      const clampedHeight = Math.min(height, availableHeight);
      const left = Math.max(bounds.left + edgeX,
        Math.min(rect.right - clampedWidth, bounds.right - clampedWidth - edgeX));
      const preferredTop = above ? rect.top - GAP_PX - clampedHeight : rect.bottom + GAP_PX;
      const top = Math.max(bounds.top + edgeY, Math.min(preferredTop, bounds.bottom - clampedHeight - edgeY));

      panel.style.setProperty("width", `${clampedWidth}px`, "important");
      panel.style.setProperty("height", `${clampedHeight}px`, "important");
      panel.style.setProperty("bottom", "auto", "important");
      panel.style.setProperty("left", `${left}px`, "important");
      panel.style.setProperty("top", `${top}px`, "important");
      const placed = panel.getBoundingClientRect();
      const offsetLeft = placed.left - left;
      const offsetTop = placed.top - top;
      if (Math.abs(offsetLeft) >= 0.5) panel.style.setProperty("left", `${left - offsetLeft}px`, "important");
      if (Math.abs(offsetTop) >= 0.5) panel.style.setProperty("top", `${top - offsetTop}px`, "important");
    }

    function onWindowMessage(event) {
      if (!panel || !frame || event.source !== frame.contentWindow) return;
      if (typeof event.origin !== "string" || !event.origin.startsWith("chrome-extension://")) return;
      const data = event.data;
      if (!data || typeof data !== "object" || data.source !== core.PLAYER_MENU_CHANNEL) return;
      if (data.type === "resize") {
        if (Number.isFinite(data.height) && data.height > 0) {
          height = Math.ceil(data.height);
          place();
        }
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
      events.clear();
      resizeObserver?.disconnect();
      resizeObserver = null;
      chrome.runtime.onConnect.removeListener(onConnect);
      panel.remove();
      panel = null;
      frame = null;
      syncButtonState();
      if (shouldRestoreFocus) getActionButton()?.focus({ preventScroll: true });
    }

    function open() {
      if (panel) return;
      const anchor = getActionButton() ?? getButton();
      if (!anchor) return;
      height = DEFAULT_HEIGHT;
      panel = document.createElement("div");
      panel.id = MENU_ID;
      panel.dataset.streamCropPlayerMenu = "";
      panel.lang = resolvedUILanguage;
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", t("Reframe"));

      frame = document.createElement("iframe");
      frame.dataset.streamCropPlayerMenuFrame = "";
      frame.title = t("Reframe");
      frame.src = MENU_URL;

      panel.append(frame);
      getPlayerContainer(anchor).append(panel);
      place();

      events.listen(window, "message", onWindowMessage);
      events.listen(document, "pointerdown", onPointerDown, true);
      events.listen(document, "keydown", onKeyDown, true);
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
      frame.focus({ preventScroll: true });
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

    return {
      close,
      toggle,
      isOpen: () => Boolean(panel),
      syncButtonState
    };
  }

  globalThis.StreamCropPlayerMenu = Object.freeze({ create });
})();
