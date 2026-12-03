(() => {
  if (globalThis.StreamCropPageToast) return;

  function create({ t, resolvedUILanguage, setButtonContent }) {
    const core = globalThis.StreamCropCore;
    const { getOverlayHost } = globalThis.StreamCropUI;
    let activePageToastController = null;

    function getEnlargedView() {
      const root = document.getElementById(core.ROOT_ID);
      return root?.matches("[data-stream-crop-stream-visible]:not([hidden])") ? root : null;
    }

    function showPageToast(message, { duration, tone = "neutral" } = {}) {
      const events = core.createEventScope();
      activePageToastController?.remove();

      const toast = document.createElement("div");
      const messageElement = document.createElement("span");
      const closeButton = document.createElement("button");
      toast.dataset.streamCropPageToast = "";
      toast.lang = resolvedUILanguage;
      messageElement.dataset.streamCropPageToastMessage = "";
      messageElement.textContent = message;
      closeButton.type = "button";
      closeButton.dataset.streamCropPageToastClose = "";
      setButtonContent(closeButton, t("Dismiss"), "close", { iconOnly: true });
      toast.append(messageElement, closeButton);
      const view = getEnlargedView();
      (view ?? getOverlayHost()).appendChild(toast);
      let dismissTimer = null;
      let removed = false;
      let controller = null;
      const viewObserver = new MutationObserver(() => {
        if (view.isConnected && !view.hidden) {
          viewObserver.observe(view.parentNode, { childList: true });
          return;
        }
        viewObserver.disconnect();
        getOverlayHost().appendChild(toast);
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
        if (tone === "error") clearTimeout(dismissTimer);
      }

      controller = {
        update(nextMessage, nextTone = "neutral") {
          if (removed) return;
          messageElement.textContent = nextMessage;
          updateTone(nextTone);
        },
        dismissAfter(delay) {
          if (removed) return;
          clearTimeout(dismissTimer);
          dismissTimer = setTimeout(remove, delay);
        },
        remove
      };
      activePageToastController = controller;
      updateTone(tone);
      events.listen(closeButton, "click", remove);
      const initialDuration = duration ?? (tone === "error" ? 0 : 3200);
      if (initialDuration > 0) dismissTimer = setTimeout(remove, initialDuration);
      return controller;
    }

    return { showPageToast };
  }

  globalThis.StreamCropPageToast = Object.freeze({ create });
})();
