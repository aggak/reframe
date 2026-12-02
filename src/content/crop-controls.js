(() => {
  if (globalThis.StreamCropCropControls || !globalThis.StreamCropSession) return;

  const { t, ui, showPageToast, publishMenuState, closeMenu } = globalThis.StreamCropSession;
  const { setButtonContent } = ui;
  const { getActionShortcut, normalizeAriaKeyShortcut } = globalThis.StreamCropUI;
  const MENU_DISMISS_PRESS_MS = 300;

  function create({ state, elements, viewNavigation, syncAdBreakView }) {
    const { root, controls, menuToggle, feedbackToast, feedbackMessage, feedbackAction } = elements;
    let feedback = null;
    let feedbackActionHandler = null;
    let feedbackSequence = 0;
    let menuWasOpenOnPress = false;
    let menuClosedAt = -Infinity;
    let controlsHideTimer;
    let feedbackTimer;

    function showControls() {
      if (!state.active) return;
      if (state.restoreCropAfterAd) {
        clearTimeout(controlsHideTimer);
        controls.dataset.streamCropIdle = "true";
        return;
      }
      controls.dataset.streamCropIdle = "false";
      clearTimeout(controlsHideTimer);
      if (!state.controlsPinned) controlsHideTimer = setTimeout(hideControls, 2400);
    }

    function hideControls() {
      if (state.controlsPinned || controls.matches(":hover") || controls.contains(document.activeElement)) {
        showControls();
        return;
      }

      controls.dataset.streamCropIdle = "true";
    }

    function pinControls() {
      state.controlsPinned = true;
      showControls();
    }

    function releaseControls() {
      state.controlsPinned = state.menuOpen || state.feedbackVisible;
      viewNavigation.sync();
      showControls();
    }

    function onControlsFocusOut(event) {
      const nextTarget = event.relatedTarget;
      if (!(nextTarget instanceof Node) || !controls.contains(nextTarget)) releaseControls();
    }

    function restoreFocusAfterFeedback() {
      const target = state.streamVisible ? root : menuToggle;
      if (
        !state.active
        || !target.isConnected
        || target.disabled
        || target.hidden
        || target.closest("[hidden], [inert]")
      ) return;
      if (state.streamVisible) viewNavigation.focusStream(true);
      else target.focus({ preventScroll: true });
    }

    function renderFeedback() {
      const onPage = Boolean(feedback) && !state.menuOpen;
      const focusWasOnAction = document.activeElement === feedbackAction;
      feedbackToast.dataset.streamCropVisible = String(onPage);
      if (!onPage) {
        feedbackAction.hidden = true;
        feedbackMessage.textContent = "";
        if (focusWasOnAction) restoreFocusAfterFeedback();
        return;
      }
      const { message, tone, action } = feedback;
      feedbackMessage.setAttribute("role", tone === "error" ? "alert" : "status");
      feedbackMessage.setAttribute("aria-live", tone === "error" ? "assertive" : "polite");
      if (feedbackMessage.textContent !== message) feedbackMessage.textContent = message;
      feedbackToast.dataset.streamCropTone = tone;
      feedbackAction.hidden = !action;
      if (action) {
        setButtonContent(feedbackAction, action.label, action.icon,
          { iconOnly: true, iconVariants: ["undo", "close"] });
      } else if (focusWasOnAction) {
        restoreFocusAfterFeedback();
      }
    }

    function hideFeedback() {
      clearTimeout(feedbackTimer);
      feedback = null;
      feedbackActionHandler = null;
      state.feedbackVisible = false;
      renderFeedback();
      releaseControls();
      publishMenuState();
    }

    function runFeedbackAction() {
      const handler = feedbackActionHandler;
      hideFeedback();
      if (handler) void handler();
    }

    function showFeedback(message, tone = "neutral", {
      duration = tone === "error" ? 0 : tone === "success" ? 3200 : 2400,
      actionLabel = tone === "error" ? "Dismiss" : "",
      onAction = null
    } = {}) {
      clearTimeout(feedbackTimer);
      feedbackSequence += 1;
      feedback = {
        id: feedbackSequence, message, tone,
        action: actionLabel
          ? { label: t(actionLabel), icon: actionLabel === "Undo" ? "undo" : "close" }
          : null
      };
      feedbackActionHandler = onAction;
      state.feedbackVisible = true;
      renderFeedback();
      viewNavigation.sync();
      pinControls();
      publishMenuState();
      if (duration > 0) feedbackTimer = setTimeout(hideFeedback, duration);
    }

    async function syncActionShortcut() {
      const shortcut = await getActionShortcut();
      if (!state.active) return;
      const ariaShortcut = normalizeAriaKeyShortcut(shortcut);
      if (ariaShortcut) {
        menuToggle.setAttribute("aria-keyshortcuts", ariaShortcut);
      } else {
        menuToggle.removeAttribute("aria-keyshortcuts");
      }
    }

    function updateMenuToggle() {
      menuToggle.hidden = state.streamVisible;
      menuToggle.setAttribute("aria-expanded", String(state.menuOpen));
      menuToggle.setAttribute("aria-label", t(state.menuOpen ? "Close {name} menu" : "Open {name} menu", {
        name: t("Reframe")
      }));
      menuToggle.title = menuToggle.getAttribute("aria-label");
    }

    function setMenuOpen(open) {
      if (open === state.menuOpen) return;
      state.menuOpen = open;
      updateMenuToggle();
      renderFeedback();
      if (open) {
        viewNavigation.sync();
        pinControls();
        return;
      }
      menuClosedAt = performance.now();
      releaseControls();
      syncAdBreakView();
    }

    function onMenuTogglePointerDown() {
      menuWasOpenOnPress = state.menuOpen
        || performance.now() - menuClosedAt < MENU_DISMISS_PRESS_MS;
    }

    async function onMenuToggleClick(event) {
      const wasOpen = event.detail === 0 ? state.menuOpen : menuWasOpenOnPress;
      menuWasOpenOnPress = false;
      if (wasOpen) {
        closeMenu();
        return;
      }
      let opened = false;
      try {
        opened = (await chrome.runtime.sendMessage({ type: "open-menu" }))?.ok === true;
      } catch {}
      if (!opened && state.active && !state.menuOpen) {
        showPageToast(t("Click the Reframe icon in the Chrome toolbar to open the menu."));
      }
    }

    function destroy() {
      clearTimeout(controlsHideTimer);
      clearTimeout(feedbackTimer);
    }

    return {
      showControls, hideControls, pinControls, releaseControls, onControlsFocusOut,
      runFeedbackAction, showFeedback, getFeedback: () => feedback, syncActionShortcut,
      updateMenuToggle, setMenuOpen, onMenuTogglePointerDown, onMenuToggleClick, destroy
    };
  }

  globalThis.StreamCropCropControls = Object.freeze({ create });
})();
