(() => {
  if (globalThis.StreamCropEmptyControls || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const { ROOT_ID, MAX_PROFILES_PER_CHANNEL, clamp, isRuntimeMessage } = core;
  const {
    t, resolvedUILanguage, ui, getChannelProfileKey, getProfileKeyChannel, normalizeProfileStore,
    showPageToast, reportMissingProfileShortcut, restartSavedMode, publishProfileState,
    setCurrentMode, clearCurrentMode, dismissCurrentMode
  } = globalThis.StreamCropSession;
  const { createIcon, createButton } = ui;
  const {
    getOverlayHost, getActionShortcut, normalizeAriaKeyShortcut, isPointInside
  } = globalThis.StreamCropUI;
  const { findMainVideo, createAutoReconnectMonitor } = globalThis.StreamCropVideo;
  const startSelection = (...args) => globalThis.StreamCropFrameEditor.start(...args);

  function startEmptyControls(video, profileKey, { menuOpen = true, menuView = "" } = {}) {
    const events = core.createEventScope();
    const root = document.createElement("div");
    root.id = ROOT_ID;
    root.lang = resolvedUILanguage;
    root.dataset.streamCropEmpty = "";
    root.dataset.streamCropStreamVisible = "true";
    const controls = document.createElement("div");
    controls.dataset.streamCropControls = "";
    const menuToggle = document.createElement("button");
    menuToggle.type = "button";
    menuToggle.dataset.streamCropMenuToggle = "";
    const menuLabel = document.createElement("span");
    menuLabel.dataset.streamCropMenuToggleLabel = "";
    menuLabel.textContent = t("Menu");
    menuToggle.append(createIcon("menu"), menuLabel);
    const panel = document.createElement("section");
    panel.id = `${ROOT_ID}_control_panel`;
    panel.dataset.streamCropControlPanel = "";
    const supportsPopover = typeof panel.showPopover === "function";
    if (supportsPopover) panel.popover = "manual";
    menuToggle.setAttribute("aria-controls", panel.id);
    const header = document.createElement("div");
    header.dataset.streamCropPanelHeader = "";
    const title = document.createElement("h2");
    title.id = `${ROOT_ID}_panel_title`;
    title.dataset.streamCropStatus = "";
    panel.setAttribute("aria-labelledby", title.id);
    title.textContent = t("Controls");
    title.dataset.streamCropStatusKind = "controls";
    const body = document.createElement("div");
    body.dataset.streamCropEmptyBody = "";
    const description = document.createElement("p");
    description.textContent = t("Select an area of the stream to enlarge.");
    const selectFrame = createButton("Select frame", "crop", { kind: "primary" });
    selectFrame.dataset.streamCropSelectFrame = "";
    const primaryAction = document.createElement("div");
    primaryAction.dataset.streamCropEmptyAction = "";
    const shortcutHint = document.createElement("p");
    shortcutHint.dataset.streamCropEmptyShortcut = "";
    shortcutHint.hidden = true;
    const shortcutLabel = document.createElement("span");
    const shortcutKey = document.createElement("kbd");
    shortcutHint.append(shortcutLabel, shortcutKey);
    primaryAction.append(selectFrame, shortcutHint);
    const close = createButton("Close", "close", { kind: "tertiary", iconOnly: true });
    close.dataset.streamCropClose = "";
    const channel = getProfileKeyChannel(profileKey);
    header.append(title, close);
    body.append(description, primaryAction);
    panel.append(header, body);
    const quickActions = document.createElement("div");
    quickActions.dataset.streamCropQuickActions = "";
    quickActions.append(menuToggle);
    controls.append(quickActions, panel);
    root.append(controls);
    getOverlayHost().append(root);
    let positionFrame = null;
    let active = true;
    let panelOpen = false;
    let controlsHidden = false;
    let controlsOffChannel = false;
    let menuSections = null;

    function positionPanel() {
      positionFrame = null;
      if (!active) return;
      const box = video.getBoundingClientRect();
      Object.assign(root.style, {
        left: `${box.left}px`, top: `${box.top}px`,
        width: `${box.width}px`, height: `${box.height}px`
      });
      if (!panelOpen) return;
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      const anchor = controls.getBoundingClientRect();
      panel.style.setProperty("--sc-control-panel-max-inline-size", `${Math.max(0, width - 16)}px`);
      panel.style.setProperty("max-height", `${Math.max(0, height - 24)}px`, "important");
      const panelBox = panel.getBoundingClientRect();
      panel.style.left = `${clamp(anchor.right - panelBox.width, left + 8,
        Math.max(left + 8, left + width - panelBox.width - 8))}px`;
      panel.style.top = `${clamp(anchor.top, top + 12,
        Math.max(top + 12, top + height - panelBox.height - 12))}px`;
    }

    function queuePosition() {
      if (active && positionFrame === null) positionFrame = requestAnimationFrame(positionPanel);
    }

    function setControlsOffChannel(offChannel) {
      const next = Boolean(offChannel);
      if (next === controlsOffChannel) return;
      controlsOffChannel = next;
      if (next) setPanelOpen(false);
      root.hidden = next;
      if (!next) queuePosition();
    }

    function setControlsHidden(hidden) {
      controlsHidden = hidden && !panelOpen;
      controls.dataset.streamCropIdle = String(controlsHidden);
    }

    function onDocumentPointer(event) {
      if (!controlsHidden || !isPointInside(root, event.clientX, event.clientY)) return;
      setControlsHidden(false);
    }

    function onWindowScroll(event) {
      if (event.target instanceof Node && !event.target.contains(video)) return;
      queuePosition();
    }

    function onSelectFrame() {
      const currentVideo = findMainVideo();
      if (!currentVideo || getChannelProfileKey() !== profileKey) return;
      clearCurrentMode();
      startSelection(currentVideo, { profileKey, returnToControls: true });
    }
    async function syncEmptyShortcut() {
      const shortcut = await getActionShortcut(null);
      if (!active) return;
      const key = shortcut ?? "Alt+Shift+F";
      shortcutLabel.textContent = t(shortcut === null ? "Default menu shortcut:" : key
        ? "Open menu:" : "Menu shortcut: Not assigned");
      shortcutKey.textContent = key;
      shortcutKey.hidden = !key;
      shortcutHint.hidden = false;
      const ariaShortcut = normalizeAriaKeyShortcut(shortcut ?? "");
      if (ariaShortcut) menuToggle.setAttribute("aria-keyshortcuts", ariaShortcut);
      else menuToggle.removeAttribute("aria-keyshortcuts");
      queuePosition();
    }

    function setPanelOpen(open, restoreFocus = false) {
      const focusWasOnToggle = document.activeElement === menuToggle;
      if (open && !panelOpen) menuSections?.show("");
      if (!open) menuSections?.dismiss();
      panel.inert = !open;
      panelOpen = open;
      menuToggle.hidden = open;
      quickActions.hidden = open;
      if (open) setControlsHidden(false);
      if (supportsPopover) {
        if (open && !panel.matches(":popover-open")) panel.showPopover();
        if (!open && panel.matches(":popover-open")) panel.hidePopover();
      } else {
        panel.hidden = !open;
      }
      menuToggle.setAttribute("aria-expanded", String(open));
      menuToggle.setAttribute("aria-label", t(open ? "Close {name} menu" : "Open {name} menu", {
        name: t("Reframe")
      }));
      menuToggle.title = menuToggle.getAttribute("aria-label");
      if (open) {
        positionPanel();
        void syncEmptyShortcut();
        if (focusWasOnToggle) selectFrame.focus({ preventScroll: true });
      }
      if (restoreFocus) menuToggle.focus({ preventScroll: true });
    }
    function onMenuToggle() { setPanelOpen(!panelOpen); }
    function onPointerDown(event) {
      if (!panelOpen) return;
      if (!event.composedPath().includes(controls)) setPanelOpen(false);
    }
    function onKeyDown(event) {
      if (!panelOpen || event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!menuSections?.escape()) setPanelOpen(false, true);
    }
    function onFullscreenChange() {
      const host = getOverlayHost();
      if (root.parentElement !== host) host.append(root);
      if (panelOpen) setPanelOpen(true);
      queuePosition();
    }
    function onStorageChanged(changes, area) {
      if (area !== "local" || !changes[profileKey]) return;
      if (normalizeProfileStore(changes[profileKey].newValue)) {
        clearCurrentMode();
        showPageToast(t("Reopen Reframe to load the profiles changed in another tab."));
      }
    }
    const resizeObserver = new ResizeObserver(queuePosition);
    resizeObserver.observe(video);
    resizeObserver.observe(panel);
    const stopReconnect = createAutoReconnectMonitor({
      video, profileKey,
      setSuspended: (suspended) => { selectFrame.disabled = suspended; },
      setOffChannel: setControlsOffChannel,
      onReconnect: async (nextVideo, nextProfileKey, { profileChanged }) => {
        const viewingState = { menuOpen: panelOpen, menuView: menuSections?.view };
        clearCurrentMode();
        if (profileChanged) {
          await restartSavedMode(nextProfileKey);
        } else {
          startEmptyControls(nextVideo, profileKey, viewingState);
        }
      }
    });
    events.listen(selectFrame, "click", onSelectFrame);
    events.listen(close, "click", dismissCurrentMode);
    events.listen(menuToggle, "click", onMenuToggle);
    events.listen(document, "keydown", onKeyDown, true);
    events.listen(document, "pointerdown", onPointerDown, true);
    events.listen(document, "pointerdown", onDocumentPointer, true);
    events.listen(document, "pointermove", onDocumentPointer, true);
    events.listen(controls, "focusin", () => setControlsHidden(false));
    events.listen(window, "resize", queuePosition);
    events.listen(window, "scroll", onWindowScroll, true);
    events.listen(document, "fullscreenchange", onFullscreenChange);
    events.listen(window.visualViewport, "resize", queuePosition);
    events.listen(window.visualViewport, "scroll", queuePosition);
    chrome.storage.onChanged.addListener(onStorageChanged);
    const emptyProfileState = Object.freeze({
      channel,
      limit: MAX_PROFILES_PER_CHANNEL,
      activeProfileId: "",
      autoStart: false,
      busy: false,
      profiles: []
    });
    setCurrentMode({
      manageProfiles(message) {
        if (isRuntimeMessage(message, "get-profile-state")) {
          return { ok: true, state: emptyProfileState };
        }
        if (isRuntimeMessage(message, "select-frame")) {
          onSelectFrame();
          return { ok: true, selecting: true };
        }
        return { ok: false, reason: "no-profile" };
      },
      activateProfileShortcut(shortcutSlot) {
        reportMissingProfileShortcut(shortcutSlot);
      },
      reveal({ expandMenu = true } = {}) {
        setPanelOpen(expandMenu);
        setControlsHidden(!expandMenu);
        if (expandMenu) {
          menuSections?.show("");
          selectFrame.focus({ preventScroll: true });
        }
      },
      teardown() {
        active = false;
        stopReconnect();
        menuSections?.destroy();
        resizeObserver.disconnect();
        if (positionFrame !== null) cancelAnimationFrame(positionFrame);
        events.clear();
        chrome.storage.onChanged.removeListener(onStorageChanged);
        root.remove();
      }
    });
    menuSections = globalThis.StreamCropControlMenu.create({
      panel, header, title, homeElements: [body, close], createButton, createIcon, t,
      onUpdate: queuePosition, initialView: menuView
    });
    setPanelOpen(menuOpen);
    setControlsHidden(!menuOpen);
    if (menuOpen && menuView) menuSections.show(menuView, { focus: true });
    else if (menuOpen) selectFrame.focus({ preventScroll: true });
    publishProfileState(emptyProfileState);
  }

  globalThis.StreamCropEmptyControls = Object.freeze({ start: startEmptyControls });
})();
