(() => {
  "use strict";

  if (globalThis.StreamCropViewNavigation) return;

  const core = globalThis.StreamCropCore;

  function createStreamReturn({ root, video, t, createButton, getState, returnToCrop }) {
    const events = core.createEventScope();
    const guide = document.createElement("div");
    guide.dataset.streamCropReturnGuide = "";
    guide.hidden = true;
    const button = createButton("Return to crop", "crop", { kind: "tertiary" });
    button.dataset.streamCropReturnButton = "";
    button.setAttribute("aria-keyshortcuts", "Escape");
    const shortcut = document.createElement("kbd");
    shortcut.textContent = "Esc";
    shortcut.setAttribute("aria-hidden", "true");
    button.append(shortcut);
    guide.append(button);
    root.append(guide);
    let enabled = false;
    let layoutFrame;
    let layoutSize = "";
    let reservedTop = 0;
    let reservedBottom = 0;
    const resizeObserver = new ResizeObserver(scheduleGuideLayout);
    const controlsObserver = new MutationObserver(records => {
      if (records.some(({ target }) => !root.contains(target))) scheduleGuideLayout();
    });

    function playerElement() {
      return video.closest('[data-a-target="video-player"], .video-player') ?? video.parentElement;
    }

    function updateGuideLayout() {
      cancelAnimationFrame(layoutFrame);
      layoutFrame = undefined;
      if (!available()) return;
      const box = video.getBoundingClientRect();
      const size = `${box.width}:${box.height}`;
      if (size !== layoutSize) {
        layoutSize = size;
        reservedTop = Math.min(48, box.height * 0.2);
        reservedBottom = Math.min(64, box.height * 0.3);
      }
      const controls = playerElement()?.querySelectorAll(
        '[data-a-target="player-controls"], [data-a-target="player-controls-container"], '
        + '[data-a-target^="player-"][data-a-target$="-button"]'
      ) ?? [];
      for (const control of controls) {
        if (root.contains(control) || control.matches('[data-a-target="player-overlay-click-handler"]')
          || control.closest('[role="menu"], [role="dialog"], [role="listbox"]')) continue;
        const bounds = control.getBoundingClientRect();
        if (!bounds.width || !bounds.height || bounds.height > box.height / 2
          || bounds.right <= box.left || bounds.left >= box.right
          || bounds.bottom <= box.top || bounds.top >= box.bottom) continue;
        if (bounds.bottom <= box.top + box.height / 2) {
          reservedTop = Math.max(reservedTop, bounds.bottom - box.top + 12);
        } else if (bounds.top >= box.top + box.height / 2) {
          reservedBottom = Math.max(reservedBottom, box.bottom - bounds.top + 12);
        }
      }
      const freeHeight = box.height - reservedTop - reservedBottom;
      const buttonHeight = button.offsetHeight;
      guide.style.setProperty("--sc-return-top", `${reservedTop}px`);
      guide.style.setProperty("--sc-return-bottom", `${reservedBottom}px`);
      guide.dataset.streamCropCompact = String(freeHeight < 112);
      guide.dataset.streamCropSpace = String(freeHeight >= Math.max(40, buttonHeight + 8));
    }

    function scheduleGuideLayout() {
      if (!enabled || layoutFrame !== undefined) return;
      layoutFrame = requestAnimationFrame(updateGuideLayout);
    }

    function available() {
      const state = getState();
      return state.manualStream && !state.unavailable && !state.menuOpen;
    }

    function sync() {
      const next = available();
      guide.hidden = !next;
      if (next && !enabled) {
        layoutSize = "";
        resizeObserver.observe(video);
        resizeObserver.observe(root);
        const player = playerElement();
        if (player) controlsObserver.observe(player, {
          subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden"]
        });
        root.setAttribute("aria-keyshortcuts", "Escape");
      } else if (!next && enabled) {
        resizeObserver.disconnect();
        controlsObserver.disconnect();
        cancelAnimationFrame(layoutFrame);
        layoutFrame = undefined;
        root.removeAttribute("aria-keyshortcuts");
        guide.dataset.streamCropKeyboard = "false";
      }
      enabled = next;
      if (next) updateGuideLayout();
    }

    events.listen(button, "pointerdown", event => event.stopPropagation());
    events.listen(button, "pointerup", event => event.stopPropagation());
    events.listen(button, "click", event => {
      event.stopPropagation();
      if (available()) returnToCrop(event);
    });
    events.listen(button, "dblclick", event => event.stopPropagation());

    function focus(keyboard) {
      guide.dataset.streamCropKeyboard = String(keyboard);
      (keyboard ? button : root).focus({ preventScroll: true });
    }

    return { sync, focus, destroy() {
      events.clear();
      resizeObserver.disconnect();
      controlsObserver.disconnect();
      cancelAnimationFrame(layoutFrame);
      guide.remove();
    } };
  }

  function create({
    root, video, t, createButton, getState, dismissMenu, revealStream, returnToCrop
  }) {
    const events = core.createEventScope();
    let lastAction = null;
    function activateView(event, action) {
      if (event.detail > 1) return;
      if (event.detail > 0) lastAction = { x: event.clientX, y: event.clientY, time: performance.now() };
      action(event);
    }
    function stopActionContinuation(event) {
      if (event.detail < 2 || !lastAction || performance.now() - lastAction.time > 600
        || Math.hypot(event.clientX - lastAction.x, event.clientY - lastAction.y) > 8) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    events.listen(document, "click", stopActionContinuation, true);
    events.listen(document, "dblclick", stopActionContinuation, true);
    const streamReturn = createStreamReturn({ root, video, t, createButton, getState,
      returnToCrop: event => activateView(event, returnToCrop) });
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.streamCropWatchStream = "";
    button.setAttribute("aria-label", t("Watch the full stream"));
    root.append(button);

    let gesture = null;

    function sync() {
      streamReturn.sync();
      const state = getState();
      button.hidden = state.streamVisible || state.unavailable;
    }

    events.listen(button, "pointermove", event => {
      if (gesture && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 6) {
        gesture.cancelled = true;
      }
    });
    events.listen(button, "pointerleave", () => { if (gesture) gesture.cancelled = true; });
    events.listen(button, "pointerdown", event => {
      event.stopPropagation();
      const menuDismissed = dismissMenu();
      gesture = { x: event.clientX, y: event.clientY,
        cancelled: menuDismissed || event.button !== 0 || !event.isPrimary };
    });
    events.listen(button, "pointerup", event => event.stopPropagation());
    events.listen(button, "pointercancel", () => { if (gesture) gesture.cancelled = true; });
    events.listen(button, "click", event => {
      event.stopPropagation();
      const cancelled = event.detail > 0 && (!gesture || gesture.cancelled);
      gesture = null;
      if (cancelled || button.hidden || dismissMenu()) return;
      activateView(event, revealStream);
    });
    events.listen(button, "dblclick", event => event.stopPropagation());
    sync();

    return { button, sync, focusStream: streamReturn.focus,
      destroy() {
        streamReturn.destroy();
        events.clear();
      }
    };
  }

  globalThis.StreamCropViewNavigation = Object.freeze({ create });
})();
