(() => {
  if (globalThis.StreamCropPlayerMenu || !globalThis.StreamCropSession) return;

  const MENU_ID = "reframe-player-menu";
  const DEFAULT_WIDTH = 360;
  const DEFAULT_HEIGHT = 208;
  const MIN_HEIGHT = 120;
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
    let width = DEFAULT_WIDTH;
    let height = DEFAULT_HEIGHT;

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

    function place() {
      if (!panel?.isConnected) return;
      const anchor = getActionButton() ?? getButton();
      if (!anchor?.isConnected) return;
      const rect = anchor.getBoundingClientRect();
      const maxWidth = Math.max(200, innerWidth - EDGE_PX * 2);
      const clampedWidth = Math.min(width, maxWidth);
      const spaceAbove = rect.top - GAP_PX - EDGE_PX;
      const spaceBelow = innerHeight - rect.bottom - GAP_PX - EDGE_PX;
      const above = spaceAbove >= MIN_HEIGHT || spaceAbove >= spaceBelow;
      const availableHeight = Math.max(MIN_HEIGHT, Math.min(innerHeight - EDGE_PX * 2, above ? spaceAbove : spaceBelow));
      const clampedHeight = Math.min(height, availableHeight);
      const left = Math.max(EDGE_PX, Math.min(rect.right - clampedWidth, innerWidth - clampedWidth - EDGE_PX));
      const top = above
        ? Math.max(EDGE_PX, rect.top - GAP_PX - clampedHeight)
        : Math.max(EDGE_PX, Math.min(rect.bottom + GAP_PX, innerHeight - clampedHeight - EDGE_PX));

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
        if (Number.isFinite(data.width) && data.width > 0 && Number.isFinite(data.height) && data.height > 0) {
          width = Math.ceil(data.width);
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
      width = DEFAULT_WIDTH;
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
      events.listen(document, "fullscreenchange", place);
      chrome.runtime.onConnect.addListener(onConnect);
      syncButtonState();
      frame.focus({ preventScroll: true });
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
