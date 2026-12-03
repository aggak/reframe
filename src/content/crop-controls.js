(() => {
  if (globalThis.StreamCropCropControls || !globalThis.StreamCropSession) return;

  const { t, ui, publishMenuState } = globalThis.StreamCropSession;
  const { setButtonContent } = ui;

  function create({ state, elements, viewNavigation, syncAdBreakView }) {
    const { root, feedbackToast, feedbackMessage, feedbackAction } = elements;
    let feedback = null;
    let feedbackActionHandler = null;
    let feedbackValid = null;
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
      target.focus({ preventScroll: true });
    }

    function renderFeedback() {
      const onPage = Boolean(feedback) && !feedback.target && !state.menuOpen;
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

    function clearFeedback() {
      clearTimeout(feedbackTimer);
      feedback = null;
      feedbackActionHandler = null;
      feedbackValid = null;
      renderFeedback();
    }

    function hideFeedback() {
      clearFeedback();
      publishMenuState();
    }

    function getFeedback() {
      if (feedback && feedbackValid && !feedbackValid()) clearFeedback();
      return feedback;
    }

    function runFeedbackAction() {
      const handler = !feedbackValid || feedbackValid() ? feedbackActionHandler : null;
      hideFeedback();
      if (handler) void handler();
    }

    function showFeedback(message, tone = "neutral", {
      duration = tone === "error" ? 0 : tone === "success" ? 3200 : 2400,
      actionLabel = tone === "error" ? "Dismiss" : "",
      onAction = null,
      target = null,
      isValid = null
    } = {}) {
      clearTimeout(feedbackTimer);
      feedbackSequence += 1;
      feedback = {
        id: feedbackSequence, message, tone, target,
        ...(duration > 0 ? { duration, expiresAt: Date.now() + duration } : {}),
        action: actionLabel
          ? { label: t(actionLabel), icon: actionLabel === "Undo" ? "undo" : "close" }
          : null
      };
      feedbackActionHandler = onAction;
      feedbackValid = isValid;
      renderFeedback();
      publishMenuState();
      if (duration > 0) feedbackTimer = setTimeout(hideFeedback, duration);
    }

    function setMenuOpen(open) {
      if (open === state.menuOpen) return;
      state.menuOpen = open;
      renderFeedback();
      if (!open) syncAdBreakView();
    }

    function destroy() {
      clearTimeout(feedbackTimer);
    }

    return { runFeedbackAction, showFeedback, getFeedback, setMenuOpen, destroy };
  }

  globalThis.StreamCropCropControls = Object.freeze({ create });
})();
