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

    function getToastHost() {
      const root = document.getElementById(core.ROOT_ID);
      if (!root || root.hidden) return getOverlayHost();
      if (root.matches("[data-stream-crop-stream-visible]")) return root;
      if (root instanceof HTMLDialogElement && root.open
        && root.matches("[data-stream-crop-frame-editor]")) {
        return root;
      }
      return getOverlayHost();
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
      const host = getToastHost();
      host.appendChild(toast);
      let dismissTimer = null;
      let timerDeadline = 0;
      let removed = false;
      let controller = null;
      let placingEditorToast = false;
      const editorToastObserver = typeof ResizeObserver === "function"
        ? new ResizeObserver(() => placeEditorToast())
        : null;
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

      function boxesOverlap(a, b) {
        return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      }

      function toastRestBox() {
        const width = toast.offsetWidth;
        const height = toast.offsetHeight;
        const top = Number.parseFloat(getComputedStyle(toast).top) || 0;
        const left = (document.documentElement.clientWidth - width) / 2;
        return { left, right: left + width, top, bottom: top + height, width, height };
      }

      function placeEditorToast() {
        if (removed || placingEditorToast) return;
        placingEditorToast = true;
        try {
          toast.style.removeProperty("top");
          const host = toast.parentElement;
          if (!(host instanceof HTMLDialogElement)
            || !host.matches("[data-stream-crop-frame-editor]")) {
            return;
          }
          const header = host.querySelector("[data-stream-crop-editor-header]");
          if (!header) return;
          const toastBox = toastRestBox();
          if (!toastBox.width || !toastBox.height) return;
          const overlapsHeader = [...header.querySelectorAll("button")].some((button) => {
            if (!button.checkVisibility({ visibilityProperty: true })) return false;
            return boxesOverlap(toastBox, button.getBoundingClientRect());
          });
          if (!overlapsHeader) return;
          const gap = Number.parseFloat(getComputedStyle(toast).paddingTop) || 0;
          const nextTop = header.getBoundingClientRect().bottom + gap;
          toast.style.setProperty("top", `${nextTop}px`, "important");
        } finally {
          placingEditorToast = false;
        }
      }

      function watchHost(currentHost) {
        if (currentHost.id === core.ROOT_ID) {
          hostObserver.observe(currentHost, { attributes: true, attributeFilter: ["hidden", "open"] });
          if (currentHost.parentNode) {
            hostObserver.observe(currentHost.parentNode, { childList: true });
          }
        }
        placeEditorToast();
      }

      const hostObserver = new MutationObserver(() => {
        if (removed) return;
        const nextHost = getToastHost();
        if (nextHost === toast.parentElement) {
          if (nextHost.id === core.ROOT_ID && nextHost.parentNode) {
            hostObserver.observe(nextHost.parentNode, { childList: true });
          }
          return;
        }
        hostObserver.disconnect();
        nextHost.appendChild(toast);
        if (timerDeadline > 0) startTimer(Math.max(0, timerDeadline - Date.now()));
        watchHost(nextHost);
        if (editorToastObserver) {
          editorToastObserver.disconnect();
          editorToastObserver.observe(toast);
          if (nextHost instanceof HTMLDialogElement
            && nextHost.matches("[data-stream-crop-frame-editor]")) {
            editorToastObserver.observe(nextHost);
            const header = nextHost.querySelector("[data-stream-crop-editor-header]");
            if (header) editorToastObserver.observe(header);
          }
        }
      });
      watchHost(host);

      function remove() {
        if (removed) return;
        removed = true;
        clearTimeout(dismissTimer);
        hostObserver.disconnect();
        editorToastObserver?.disconnect();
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
          placeEditorToast();
        },
        remove
      };
      activePageToastController = controller;
      updateTone(tone);
      events.listen(toast, "pointerdown", (event) => event.stopPropagation());
      events.listen(window, "resize", placeEditorToast);
      if (editorToastObserver) {
        editorToastObserver.observe(toast);
        if (host instanceof HTMLDialogElement && host.matches("[data-stream-crop-frame-editor]")) {
          editorToastObserver.observe(host);
          const header = host.querySelector("[data-stream-crop-editor-header]");
          if (header) editorToastObserver.observe(header);
        }
      }
      placeEditorToast();
      events.listen(closeButton, "click", remove);
      const initialDuration = duration ?? (tone === "error" ? 0 : 3200);
      if (initialDuration > 0) {
        dismissTimer = setTimeout(remove, initialDuration);
        startTimer(initialDuration);
      }
      return controller;
    }

    function clearPageToast() {
      activePageToastController?.remove();
    }

    return { showPageToast, clearPageToast };
  }

  globalThis.StreamCropPageToast = Object.freeze({ create });
})();
