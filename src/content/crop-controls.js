(() => {
  if (globalThis.StreamCropCropControls || !globalThis.StreamCropSession) return;

  const { t, ui, publishMenuState } = globalThis.StreamCropSession;
  const { setButtonContent } = ui;

  const EXIT_IDLE_DELAY = 2500;

  function create({ state, elements, viewNavigation, syncAdBreakView, exitFullWindow }) {
    const { root, feedbackToast, feedbackMessage, feedbackAction } = elements;
    const exitButton = elements.exitFullWindow;
    let exitIdleTimer;
    let feedback = null;
    let feedbackActionHandler = null;
    let feedbackValid = null;
    let feedbackSequence = 0;
    let undoTimerId = 0;
    let renderedUndoTimerId = 0;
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
        feedbackToast.dataset.streamCropFeedbackUndo = "false";
        feedbackToast.style.removeProperty("--sc-feedback-duration");
        feedbackToast.style.removeProperty("--sc-feedback-delay");
        renderedUndoTimerId = 0;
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
      const isUndo = action?.icon === "undo";
      const hasUndoTimer = isUndo && feedback.duration > 0 && Boolean(feedback.expiresAt) && undoTimerId > 0;
      if (hasUndoTimer) {
        if (renderedUndoTimerId !== undoTimerId) {
          if (renderedUndoTimerId) {
            feedbackToast.dataset.streamCropFeedbackUndo = "false";
            void feedbackToast.offsetWidth;
          }
          const remaining = Math.max(0, feedback.expiresAt - Date.now());
          const elapsed = Math.max(0, feedback.duration - remaining);
          feedbackToast.style.setProperty("--sc-feedback-duration", `${feedback.duration}ms`);
          feedbackToast.style.setProperty("--sc-feedback-delay", `-${elapsed}ms`);
          renderedUndoTimerId = undoTimerId;
        }
        feedbackToast.dataset.streamCropFeedbackUndo = "true";
      } else {
        feedbackToast.dataset.streamCropFeedbackUndo = String(isUndo);
        feedbackToast.style.removeProperty("--sc-feedback-duration");
        feedbackToast.style.removeProperty("--sc-feedback-delay");
        renderedUndoTimerId = 0;
      }
      feedbackAction.hidden = !action;
      if (action) {
        setButtonContent(feedbackAction, action.label, action.icon,
          { iconOnly: !isUndo, iconVariants: ["undo", "close"] });
      } else if (focusWasOnAction) {
        restoreFocusAfterFeedback();
      }
    }

    function clearFeedback() {
      clearTimeout(feedbackTimer);
      feedback = null;
      feedbackActionHandler = null;
      feedbackValid = null;
      undoTimerId = 0;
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
      const keepUndo = tone === "success"
        && !actionLabel
        && !target
        && !feedback?.target
        && feedback?.action?.icon === "undo"
        && (!feedbackValid || feedbackValid())
        && feedback.duration > 0
        && feedback.expiresAt > Date.now();
      if (keepUndo) {
        feedbackSequence += 1;
        feedback = { ...feedback, id: feedbackSequence, message, tone };
        renderFeedback();
        publishMenuState();
        return;
      }
      clearTimeout(feedbackTimer);
      feedbackSequence += 1;
      feedback = {
        id: feedbackSequence, message, tone, target,
        ...(duration > 0 ? { duration, expiresAt: Date.now() + duration } : {}),
        action: actionLabel
          ? { label: t(actionLabel), icon: actionLabel === "Undo" ? "undo" : "close" }
          : null
      };
      undoTimerId = feedback.action?.icon === "undo" && duration > 0 ? feedbackSequence : 0;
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

    function hideExitWhenIdle() {
      if (exitButton.matches(":hover")) {
        exitIdleTimer = setTimeout(hideExitWhenIdle, EXIT_IDLE_DELAY);
        return;
      }
      root.dataset.streamCropPointerActive = "false";
    }

    function onRootPointerMove() {
      clearTimeout(exitIdleTimer);
      root.dataset.streamCropPointerActive = "true";
      exitIdleTimer = setTimeout(hideExitWhenIdle, EXIT_IDLE_DELAY);
    }

    function onExitClick(event) {
      event.stopPropagation();
      exitFullWindow();
    }

    function stopExitPointer(event) {
      event.stopPropagation();
    }

    root.dataset.streamCropPointerActive = "false";
    root.addEventListener("pointermove", onRootPointerMove);
    exitButton.addEventListener("click", onExitClick);
    exitButton.addEventListener("pointerdown", stopExitPointer);
    exitButton.addEventListener("dblclick", stopExitPointer);

    function destroy() {
      clearTimeout(feedbackTimer);
      clearTimeout(exitIdleTimer);
      root.removeEventListener("pointermove", onRootPointerMove);
      exitButton.removeEventListener("click", onExitClick);
      exitButton.removeEventListener("pointerdown", stopExitPointer);
      exitButton.removeEventListener("dblclick", stopExitPointer);
    }

    return { runFeedbackAction, showFeedback, getFeedback, setMenuOpen, destroy };
  }

  globalThis.StreamCropCropControls = Object.freeze({ create });
})();
