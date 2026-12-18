(() => {
  if (globalThis.StreamCropPlayerTip || !globalThis.StreamCropSession) return;

  const SEEN_KEY = "__stream_crop_player_tip_seen";
  const VISIBLE_DURATION_MS = 10000;
  const CHECK_INTERVAL_MS = 200;
  const GAP_PX = 10;
  const EDGE_PX = 8;
  const ARROW_INSET_PX = 24;
  const { t, resolvedUILanguage, ui } = globalThis.StreamCropSession;
  const { getOverlayHost } = globalThis.StreamCropUI;

  function getVisibleRect(element, { ignoreFading = false } = {}) {
    if (!element?.isConnected || document.hidden) return null;
    const fullscreen = document.fullscreenElement;
    if (fullscreen && !fullscreen.contains(element)) return null;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || rect.bottom <= 0 || rect.top >= innerHeight
      || rect.right <= 0 || rect.left >= innerWidth) return null;
    for (let node = element; node instanceof Element; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return null;
      if (!ignoreFading && Number(style.opacity) < 0.5) return null;
    }
    return rect;
  }

  function create({ getButton }) {
    let finished = false;
    let seen = false;
    let started = false;
    let tip = null;
    let timer = null;
    let shownFor = 0;
    let lastTick = 0;

    function build() {
      const element = document.createElement("div");
      const message = document.createElement("span");
      const close = document.createElement("button");
      element.dataset.streamCropPlayerTip = "";
      element.lang = resolvedUILanguage;
      element.setAttribute("role", "status");
      message.dataset.streamCropPlayerTipMessage = "";
      message.textContent = t("Open Reframe here to enlarge an area of the video");
      close.type = "button";
      close.dataset.streamCropPlayerTipClose = "";
      ui.setButtonContent(close, t("Dismiss"), "close", { iconOnly: true });
      close.addEventListener("click", (event) => {
        event.stopPropagation();
        finish(true);
      });
      element.append(message, close);
      return element;
    }

    function place(rect) {
      const width = tip.offsetWidth;
      const center = rect.left + rect.width / 2;
      const left = Math.max(EDGE_PX, Math.min(center - width + ARROW_INSET_PX, innerWidth - width - EDGE_PX));
      tip.style.setProperty("left", `${left}px`, "important");
      tip.style.setProperty("bottom", `${innerHeight - rect.top + GAP_PX}px`, "important");
      tip.style.setProperty("--sc-tip-arrow-x", `${Math.max(12, Math.min(center - left, width - 12))}px`);
    }

    function update() {
      if (finished) return;
      const rect = getVisibleRect(getButton(), { ignoreFading: Boolean(tip && !tip.hidden) });
      if (!rect) {
        if (tip) tip.hidden = true;
        lastTick = 0;
        return;
      }
      tip ??= build();
      const host = getOverlayHost();
      if (tip.parentNode !== host) host.append(tip);
      tip.hidden = false;
      place(rect);
      const now = performance.now();
      if (lastTick) shownFor += now - lastTick;
      lastTick = now;
      if (shownFor >= VISIBLE_DURATION_MS) finish(true);
    }

    function onPointerDown(event) {
      if (!tip || tip.hidden || tip.contains(event.target) || getButton()?.contains(event.target)) return;
      finish(false);
    }

    function onKeyDown(event) {
      if (event.key === "Escape" && tip && !tip.hidden) finish(true);
    }

    function onStorageChanged(changes, area) {
      if (area !== "local" || changes[SEEN_KEY]?.newValue !== true) return;
      seen = true;
      finish(false);
    }

    function finish(markSeen) {
      if (markSeen && !seen) {
        seen = true;
        void chrome.storage.local.set({ [SEEN_KEY]: true }).catch(() => {});
      }
      if (finished) return;
      finished = true;
      clearInterval(timer);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("fullscreenchange", update);
      window.removeEventListener("resize", update);
      if (started) chrome.storage.onChanged.removeListener(onStorageChanged);
      tip?.remove();
      tip = null;
    }

    async function start() {
      try {
        if ((await chrome.storage.local.get(SEEN_KEY))[SEEN_KEY] === true) {
          seen = true;
          finished = true;
        }
      } catch {
        finished = true;
      }
      if (finished) return;
      started = true;
      chrome.storage.onChanged.addListener(onStorageChanged);
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("keydown", onKeyDown, true);
      document.addEventListener("fullscreenchange", update);
      window.addEventListener("resize", update);
      timer = setInterval(update, CHECK_INTERVAL_MS);
      update();
    }

    void start();
    return {
      markSeen: () => finish(true),
      destroy: () => finish(false)
    };
  }

  globalThis.StreamCropPlayerTip = Object.freeze({ create });
})();
