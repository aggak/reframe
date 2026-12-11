(() => {
  if (globalThis.StreamCropPageToast) return;

  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const MARK_ARROWS = [
    "8.8,7.2 12.2,3.8",
    "9.25,3.5 12.5,3.5 12.5,6.75",
    "7.2,8.8 3.8,12.2",
    "6.75,12.5 3.5,12.5 3.5,9.25"
  ];

  function create({ t, resolvedUILanguage, setButtonContent }) {
    const core = globalThis.StreamCropCore;
    const { createIcon, getOverlayHost } = globalThis.StreamCropUI;
    let activePageToastController = null;

    function getEnlargedView() {
      const root = document.getElementById(core.ROOT_ID);
      return root?.matches("[data-stream-crop-stream-visible]:not([hidden])") ? root : null;
    }

    function createMarkIcon() {
      const svg = document.createElementNS(SVG_NAMESPACE, "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      const rect = document.createElementNS(SVG_NAMESPACE, "rect");
      rect.setAttribute("x", "0.5");
      rect.setAttribute("y", "0.5");
      rect.setAttribute("width", "15");
      rect.setAttribute("height", "15");
      rect.setAttribute("rx", "3.5");
      svg.appendChild(rect);
      for (const points of MARK_ARROWS) {
        const arrow = document.createElementNS(SVG_NAMESPACE, "polyline");
        arrow.setAttribute("points", points);
        svg.appendChild(arrow);
      }
      return svg;
    }

    function showPageToast(message, { duration, tone = "neutral", icon, announcement } = {}) {
      const events = core.createEventScope();
      activePageToastController?.remove();

      const toast = document.createElement("div");
      const iconElement = document.createElement("span");
      iconElement.dataset.streamCropPageToastIcon = icon ?? "mark";
      iconElement.setAttribute("aria-hidden", "true");
      iconElement.appendChild(icon ? createIcon(icon) : createMarkIcon());
      const messageElement = document.createElement("span");
      const announcementElement = document.createElement("span");
      announcementElement.className = "sc-visually-hidden";
      if (announcement) {
        messageElement.setAttribute("aria-hidden", "true");
        announcementElement.textContent = announcement;
      }
      const closeButton = document.createElement("button");
      const timerElement = document.createElement("span");
      timerElement.dataset.streamCropPageToastTimer = "";
      timerElement.setAttribute("aria-hidden", "true");
      timerElement.hidden = true;
      toast.dataset.streamCropPageToast = "";
      toast.lang = resolvedUILanguage;
      messageElement.dataset.streamCropPageToastMessage = "";
      messageElement.textContent = message;
      closeButton.type = "button";
      closeButton.dataset.streamCropPageToastClose = "";
      setButtonContent(closeButton, t("Dismiss"), "close", { iconOnly: true });
      toast.append(iconElement, messageElement, announcementElement, closeButton, timerElement);
      const view = getEnlargedView();
      (view ?? getOverlayHost()).appendChild(toast);
      let dismissTimer = null;
      let timerDeadline = 0;
      let removed = false;
      let controller = null;
      function startTimer(delay) {
        if (!delay || delay <= 0 || tone === "error") {
          timerElement.hidden = true;
          timerDeadline = 0;
          return;
        }
        timerDeadline = Date.now() + delay;
        timerElement.hidden = false;
        toast.style.setProperty("--sc-toast-duration", `${delay}ms`);
        timerElement.style.animation = "none";
        void timerElement.offsetWidth;
        timerElement.style.animation = "";
      }

      const viewObserver = new MutationObserver(() => {
        if (view.isConnected && !view.hidden) {
          viewObserver.observe(view.parentNode, { childList: true });
          return;
        }
        viewObserver.disconnect();
        getOverlayHost().appendChild(toast);
        if (timerDeadline > 0) startTimer(Math.max(0, timerDeadline - Date.now()));
      });
      if (view) {
        viewObserver.observe(view, { attributes: true, attributeFilter: ["hidden"] });
        viewObserver.observe(view.parentNode, { childList: true });
      }

      function remove() {
        if (removed) return;
        removed = true;
        clearTimeout(dismissTimer);
        viewObserver.disconnect();
        events.clear();
        toast.remove();
        if (activePageToastController === controller) activePageToastController = null;
      }

      function updateTone(nextTone) {
        tone = nextTone;
        toast.dataset.streamCropTone = tone;
        toast.setAttribute("role", tone === "error" ? "alert" : "status");
        closeButton.hidden = tone !== "error";
        if (tone === "error") {
          clearTimeout(dismissTimer);
          timerElement.hidden = true;
          timerDeadline = 0;
        }
      }

      controller = {
        update(nextMessage, nextTone = "neutral") {
          if (removed) return;
          messageElement.textContent = nextMessage;
          messageElement.removeAttribute("aria-hidden");
          announcementElement.textContent = "";
          updateTone(nextTone);
        },
        dismissAfter(delay) {
          if (removed) return;
          clearTimeout(dismissTimer);
          dismissTimer = setTimeout(remove, delay);
          startTimer(delay);
        },
        remove
      };
      activePageToastController = controller;
      updateTone(tone);
      events.listen(closeButton, "click", remove);
      const initialDuration = duration ?? (tone === "error" ? 0 : 3200);
      if (initialDuration > 0) {
        dismissTimer = setTimeout(remove, initialDuration);
        startTimer(initialDuration);
      }
      return controller;
    }

    return { showPageToast };
  }

  globalThis.StreamCropPageToast = Object.freeze({ create });
})();
