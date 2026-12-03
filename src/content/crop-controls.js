(() => {
  if (globalThis.StreamCropCropControls || !globalThis.StreamCropSession) return;

  const { t, ui, publishMenuState } = globalThis.StreamCropSession;
  const { setButtonContent } = ui;

  function create({ state, elements, viewNavigation, syncAdBreakView }) {
    const { root, feedbackToast, feedbackMessage, feedbackAction } = elements;
    let feedback = null;
    let feedbackActionHandler = null;
    let feedbackSequence = 0;
    let feedbackTimer;

    function restoreFocusAfterFeedback() {
      const target = state.streamVisible ? root : viewNavigation.button;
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
      renderFeedback();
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
      renderFeedback();
      publishMenuState();
      if (duration > 0) feedbackTimer = setTimeout(hideFeedback, duration);
    }

    function setMenuOpen(open) {
      if (open === state.menuOpen) return;
      state.menuOpen = open;
      renderFeedback();
      viewNavigation.sync();
      if (!open) syncAdBreakView();
    }

    function destroy() {
      clearTimeout(feedbackTimer);
    }

    return { runFeedbackAction, showFeedback, getFeedback: () => feedback, setMenuOpen, destroy };
  }

  globalThis.StreamCropCropControls = Object.freeze({ create });
})();
