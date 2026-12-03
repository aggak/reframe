(() => {
  "use strict";

  if (globalThis.StreamCropViewNavigation) return;

  const core = globalThis.StreamCropCore;

  function create({ root, thumbnails, t, getState, dismissMenu, revealStream }) {
    const events = core.createEventScope();
    let lastAction = null;
    function stopActionContinuation(event) {
      if (event.detail < 2 || !lastAction || performance.now() - lastAction.time > 600
        || Math.hypot(event.clientX - lastAction.x, event.clientY - lastAction.y) > 8) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    events.listen(document, "click", stopActionContinuation, true);
    events.listen(document, "dblclick", stopActionContinuation, true);
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.streamCropWatchStream = "";
    button.setAttribute("aria-label", t("Watch the full stream"));
    const hint = document.createElement("div");
    hint.dataset.streamCropReturnHint = "";
    hint.setAttribute("role", "status");
    hint.dataset.streamCropVisible = "false";
    root.append(button, hint);

    let hintTimer;

    function showHint() {
      hideHint();
      void hint.offsetWidth;
      hint.dataset.streamCropVisible = "true";
      hint.textContent = t("Press Esc to return to the crop");
      hintTimer = setTimeout(hideHint, 3000);
    }

    function hideHint() {
      clearTimeout(hintTimer);
      hint.dataset.streamCropVisible = "false";
      hint.textContent = "";
    }

    function sync() {
      const state = getState();
      button.hidden = state.streamVisible || state.unavailable;
    }

    function bindWatchButton(target) {
      let gesture = null;
      events.listen(target, "pointermove", event => {
        if (gesture && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 6) {
          gesture.cancelled = true;
        }
      });
      events.listen(target, "pointerleave", () => { if (gesture) gesture.cancelled = true; });
      events.listen(target, "pointerdown", event => {
        event.stopPropagation();
        const menuDismissed = dismissMenu();
        gesture = { x: event.clientX, y: event.clientY,
          cancelled: menuDismissed || event.button !== 0 || !event.isPrimary };
      });
      events.listen(target, "pointerup", event => event.stopPropagation());
      events.listen(target, "pointercancel", () => { if (gesture) gesture.cancelled = true; });
      events.listen(target, "click", event => {
        event.stopPropagation();
        const cancelled = event.detail > 0 && (!gesture || gesture.cancelled);
        gesture = null;
        if (cancelled || target.hidden || dismissMenu() || event.detail > 1) return;
        if (event.detail > 0) lastAction = { x: event.clientX, y: event.clientY, time: performance.now() };
        revealStream();
      });
      events.listen(target, "dblclick", event => event.stopPropagation());
    }

    bindWatchButton(button);
    for (const thumbnail of thumbnails) bindWatchButton(thumbnail.button);
    sync();

    return { button, sync, showHint, hideHint, destroy() {
      hideHint();
      events.clear();
    } };
  }

  globalThis.StreamCropViewNavigation = Object.freeze({ create });
})();
