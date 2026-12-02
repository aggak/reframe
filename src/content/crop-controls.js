(() => {
  if (globalThis.StreamCropCropControls || !globalThis.StreamCropSession) return;

  const { clamp } = globalThis.StreamCropCore;
  const { t, ui } = globalThis.StreamCropSession;
  const { setButtonContent } = ui;
  const { getActionShortcut, normalizeAriaKeyShortcut } = globalThis.StreamCropUI;

  function create({ state, elements, viewNavigation, syncAdBreakView }) {
    const {
      root, controls, quickActions, menuToggle, menuToggleLabel, controlPanel, panelHeader,
      feedbackToast, feedbackMessage, feedbackAction, supportsControlPopover
    } = elements;
    let feedbackActionHandler = null;
    let controlPanelAnchorLeft = null;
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

    function hideFeedback({ restoreFocus = false } = {}) {
      const shouldRestoreFocus = restoreFocus || document.activeElement === feedbackAction;
      clearTimeout(feedbackTimer);
      state.feedbackVisible = false;
      feedbackToast.dataset.streamCropVisible = "false";
      feedbackAction.hidden = true;
      feedbackActionHandler = null;
      feedbackMessage.textContent = "";
      releaseControls();
      if (shouldRestoreFocus) restoreFocusAfterFeedback();
    }

    function onFeedbackActionClick() {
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
      feedbackMessage.setAttribute("role", tone === "error" ? "alert" : "status");
      feedbackMessage.setAttribute("aria-live", tone === "error" ? "assertive" : "polite");
      feedbackMessage.textContent = message;
      feedbackToast.dataset.streamCropTone = tone;
      feedbackToast.dataset.streamCropVisible = "true";
      state.feedbackVisible = true;
      viewNavigation.sync();
      feedbackActionHandler = onAction;
      const shouldRestoreFocus = !actionLabel && document.activeElement === feedbackAction;
      feedbackAction.hidden = !actionLabel;
      if (actionLabel) {
        setButtonContent(
          feedbackAction,
          t(actionLabel),
          actionLabel === "Undo" ? "undo" : "close",
          { iconOnly: true, iconVariants: ["undo", "close"] }
        );
      }
      pinControls();
      if (shouldRestoreFocus) restoreFocusAfterFeedback();
      if (duration > 0) feedbackTimer = setTimeout(hideFeedback, duration);
    }

    function syncFeedbackPlacement() {
      if (state.menuOpen) {
        panelHeader.after(feedbackToast);
        return;
      }
      controls.insertBefore(feedbackToast, controlPanel);
    }

    async function syncActionShortcut() {
      const shortcut = await getActionShortcut();
      if (!state.active) return "";
      const ariaShortcut = normalizeAriaKeyShortcut(shortcut);
      if (ariaShortcut) {
        menuToggle.setAttribute("aria-keyshortcuts", ariaShortcut);
      } else {
        menuToggle.removeAttribute("aria-keyshortcuts");
      }
      return shortcut;
    }

    function updateMenuToggle() {
      if (state.streamVisible) {
        menuToggle.hidden = true;
        return;
      }
      menuToggle.hidden = false;
      menuToggle.setAttribute("aria-expanded", String(state.menuOpen));
      menuToggle.setAttribute("aria-label", t(state.menuOpen ? "Close {name} menu" : "Open {name} menu", {
        name: t("Reframe")
      }));
      menuToggle.title = menuToggle.getAttribute("aria-label");
      menuToggleLabel.textContent = t("Menu");
    }

    function applyMenuDisclosureState(open, { restoreFocus = false } = {}) {
      if (open && !state.menuOpen) state.menuSections?.show("");
      if (!open) state.menuSections?.dismiss();
      controlPanel.inert = !open;
      state.menuOpen = Boolean(open);
      viewNavigation.sync();
      updateMenuToggle();
      syncFeedbackPlacement();

      if (state.menuOpen) {
        pinControls();
      } else {
        releaseControls();
        if (restoreFocus) menuToggle.focus({ preventScroll: true });
        syncAdBreakView();
      }
    }

    function positionControlPanel({ reanchor = false } = {}) {
      if (!supportsControlPopover || !state.menuOpen || !controlPanel.matches(":popover-open")) return;
      const margin = 8;
      const gap = 6;
      const rootBox = root.getBoundingClientRect();
      const triggerBox = quickActions.getBoundingClientRect();
      const viewport = window.visualViewport;
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportRight = viewportLeft + (viewport?.width ?? window.innerWidth);
      const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
      const availableLeft = Math.max(viewportLeft, rootBox.left) + margin;
      const availableRight = Math.min(viewportRight, rootBox.right) - margin;
      const availableWidth = Math.max(0, availableRight - availableLeft);
      controlPanel.style.setProperty(
        "--sc-control-panel-max-inline-size",
        `${availableWidth}px`
      );
      const panelFontSize = parseFloat(getComputedStyle(controlPanel).fontSize) || 16;
      if (triggerBox.width >= panelFontSize * 21) {
        controlPanel.style.setProperty(
          "--sc-control-panel-anchor-inline-size",
          `${triggerBox.width}px`
        );
      } else {
        controlPanel.style.removeProperty("--sc-control-panel-anchor-inline-size");
      }
      const panelBox = controlPanel.getBoundingClientRect();
      const minimumLeft = availableLeft;
      const maximumLeft = Math.max(minimumLeft, availableRight - panelBox.width);
      const desiredLeft = clamp(
        triggerBox.right - panelBox.width,
        minimumLeft,
        maximumLeft
      );
      if (reanchor || controlPanelAnchorLeft === null) {
        controlPanelAnchorLeft = desiredLeft;
      }
      const left = clamp(controlPanelAnchorLeft, minimumLeft, maximumLeft);
      const belowTop = triggerBox.bottom + gap;
      const aboveTop = triggerBox.top - panelBox.height - gap;
      const top = belowTop + panelBox.height <= viewportBottom - margin
        ? belowTop
        : Math.max(viewportTop + margin, aboveTop);

      controlPanel.style.left = `${left}px`;
      controlPanel.style.top = `${top}px`;
    }

    function requestControlPanelReposition(options = {}) {
      positionControlPanel(options);
    }

    function setMenuOpen(open, options = {}) {
      const shouldOpen = Boolean(open);
      if (supportsControlPopover) {
        const isOpen = controlPanel.matches(":popover-open");
        if (shouldOpen && !isOpen) {
          applyMenuDisclosureState(true, options);
          controlPanelAnchorLeft = null;
          controlPanel.style.visibility = "hidden";
          try {
            controlPanel.showPopover();
            positionControlPanel({ reanchor: true });
          } finally {
            controlPanel.style.removeProperty("visibility");
          }
          return;
        }
        if (!shouldOpen && isOpen) {
          controlPanel.hidePopover();
          controlPanelAnchorLeft = null;
        }
      } else {
        controlPanel.hidden = !shouldOpen;
      }
      applyMenuDisclosureState(shouldOpen, options);
      if (shouldOpen) positionControlPanel();
    }

    function onControlPanelToggle() {
      if (!supportsControlPopover) return;
      const isOpen = controlPanel.matches(":popover-open");
      if (isOpen !== state.menuOpen) applyMenuDisclosureState(isOpen);
      if (isOpen && (!controlPanel.style.left || !controlPanel.style.top)) {
        positionControlPanel();
      }
    }

    function destroy() {
      clearTimeout(controlsHideTimer);
      clearTimeout(feedbackTimer);
    }

    return {
      showControls, hideControls, pinControls, releaseControls, onControlsFocusOut,
      onFeedbackActionClick, showFeedback, syncActionShortcut, updateMenuToggle,
      positionControlPanel, requestControlPanelReposition, setMenuOpen, onControlPanelToggle,
      destroy
    };
  }

  globalThis.StreamCropCropControls = Object.freeze({ create });
})();
