(() => {
  if (globalThis.__streamCropLoaded) return;

  const core = globalThis.StreamCropCore;
  if (!core) {
    console.error("Extension: core module is unavailable.");
    return;
  }
  globalThis.__streamCropLoaded = true;
  const {
    ROOT_ID,
    PROFILE_STORE_VERSION,
    MAX_PROFILES_PER_CHANNEL,
    clamp,
    normalizeCrop,
    normalizeProfile,
    createProfileId,
    getAvailableProfileShortcutSlot,
    isRuntimeMessage
  } = core;
  const resolvedUILanguage = core.resolveUILanguage(
    chrome.i18n.getUILanguage?.() ?? navigator.language
  );
  const t = core.createTranslator(resolvedUILanguage);
  const { createIcon, setButtonContent, createButton, createThumbnailRows } = globalThis.StreamCropUI.create({ t });
  const {
    findMainVideo, waitForMainVideo, createAutoReconnectMonitor,
    getVisibleVideoRect, drawCropFrame, getVideoThumbnailLayout
  } = globalThis.StreamCropVideo;
  const getChannelProfileKey = () => core.getChannelProfileKey(location.pathname);
  const normalizeProfileName = (name, fallback = t("Profile")) => (
    core.normalizeProfileName(name, fallback)
  );
  const createProfileStore = (profile) => core.createProfileStore(profile, t);
  const normalizeProfileStore = (stored) => core.normalizeProfileStore(stored, t);
  let teardown = null;
  let revealCurrentMode = null;
  let activateProfileShortcut = null;
  let manageProfilesFromPanel = null;
  let updateMenuProfiles = null;
  const PROFILE_MANAGEMENT_MESSAGES = new Set([
    "get-profile-state",
    "select-frame",
    "select-profile",
    "create-profile",
    "rename-profile",
    "delete-profile",
    "set-auto-start"
  ]);
  let startOperation = null;
  let autoStartSuppressedKey = null;
  let activePageToastController = null;
  const {
    getProfileChangeFingerprint,
    consumeOwnProfileWrite,
    getProfileWriteEpoch,
    enqueueProfileWrite,
    writeProfileValue,
    beginProfileConflictRecovery,
    settleProfileWrites
  } = globalThis.StreamCropProfileStorage;

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return undefined;
    if (isRuntimeMessage(message, "open-crop")) {
      autoStartSuppressedKey = null;
      // The icon opens the single menu on the video.
      void activate({ expandMenu: true });
      return undefined;
    }
    if (
      isRuntimeMessage(message, "activate-profile-shortcut")
      && Number.isInteger(message.shortcutSlot)
      && message.shortcutSlot >= 1
      && message.shortcutSlot <= MAX_PROFILES_PER_CHANNEL
    ) {
      autoStartSuppressedKey = null;
      void activate({ shortcutSlot: message.shortcutSlot });
      return undefined;
    }
    if (!PROFILE_MANAGEMENT_MESSAGES.has(message?.type)) return undefined;
    void respondToProfileRequest(message, sendResponse);
    return true;
  });

  async function respondToProfileRequest(message, sendResponse) {
    try {
      const result = await manageProfilesFromPanel?.(message);
      sendResponse(result ?? { ok: false, reason: "not-ready" });
    } catch {
      sendResponse({ ok: false, reason: "unavailable" });
    }
  }

  async function activate({ shortcutSlot = null, expandMenu = true } = {}) {
    if (shortcutSlot !== null && activateProfileShortcut) {
      await activateProfileShortcut(shortcutSlot);
      return;
    }
    if (teardown) {
      if (shortcutSlot === null) {
        revealCurrentMode?.({ expandMenu });
      } else {
        showPageToast(t("Finish the current task before switching profiles."));
      }
      return;
    }
    const operation = beginStartOperation();
    if (!operation) return;
    try {
      const profileKey = getChannelProfileKey();
      if (!profileKey) {
        showPageToast(t("Open a Twitch stream and wait for the video to load."));
        return;
      }

      let video = findMainVideo();
      if (!video) {
        const waitingToast = showPageToast(t("Waiting for the Twitch video to load…"), { duration: 0 });
        video = await waitForMainVideo(profileKey);
        if (!video) {
          waitingToast.update(
            t("Start the Twitch stream before opening Reframe."),
            "error"
          );
          return;
        }
        waitingToast.remove();
      }

      const startedSavedMode = await startSavedMode(profileKey, {
        openWhenMissing: shortcutSlot === null,
        shortcutSlot,
        expandMenu
      });
      if (startedSavedMode && shortcutSlot === null) revealCurrentMode?.({ expandMenu });
    } finally {
      endStartOperation(operation);
    }
  }

  function beginStartOperation() {
    if (startOperation) return null;
    const operation = {};
    startOperation = operation;
    return operation;
  }

  function endStartOperation(operation) {
    if (startOperation === operation) startOperation = null;
  }

  async function startSavedMode(
    profileKey = getChannelProfileKey(),
    {
      openWhenMissing = true, reportStorageError = true, shortcutSlot = null,
      requireAutoStart = false, expandMenu = true
    } = {}
  ) {
    await settleProfileWrites(profileKey);
    const result = await loadProfileStore(profileKey);
    if (!result.ok) {
      if (reportStorageError) {
        showPageToast(t("Reload the page to try loading your saved profiles again."), {
          tone: "error"
        });
      }
      return false;
    }

    // Ignore reads completed after Twitch navigates to another channel.
    if (profileKey !== getChannelProfileKey()) return false;
    if (requireAutoStart && (result.store?.autoStart !== true || profileKey === autoStartSuppressedKey)) {
      return false;
    }
    const currentVideo = findMainVideo();
    if (!currentVideo) return false;

    let shortcutActiveProfileChanged = false;
    if (shortcutSlot !== null) {
      const shortcutProfile = result.store?.profiles.find(
        (profile) => profile.shortcutSlot === shortcutSlot
      );
      if (!shortcutProfile) {
        showPageToast(t(
          "No profile on this channel uses shortcut {number}.",
          { number: shortcutSlot }
        ));
        return false;
      }
      shortcutActiveProfileChanged = result.store.activeProfileId !== shortcutProfile.id;
      result.store.activeProfileId = shortcutProfile.id;
    }

    const started = startModeFromProfileStore(
      currentVideo,
      profileKey,
      result.store,
      { openWhenMissing, expandMenu }
    );
    if (started && shortcutSlot !== null) {
      await activateProfileShortcut?.(shortcutSlot, {
        persistActiveSelection: shortcutActiveProfileChanged
      });
    }
    return started;
  }

  function startModeFromProfileStore(
    video,
    profileKey,
    profileStore,
    { openWhenMissing = true, expandMenu = true } = {}
  ) {
    const profile = profileStore?.profiles.find(({ id }) => id === profileStore.activeProfileId);

    if (profile) {
      startCrop(video, profile.crop, profile, profileKey, profileStore);
      return true;
    }

    if (openWhenMissing) {
      startEmptyControls(video, profileKey, { menuOpen: expandMenu });
      return true;
    }
    return false;
  }

  // The active menu reflects writes and keyboard profile switches.
  function publishProfileState(state) {
    updateMenuProfiles?.(state);
  }

  function clearCurrentMode() {
    const cleanup = teardown;
    teardown = null;
    revealCurrentMode = null;
    activateProfileShortcut = null;
    manageProfilesFromPanel = null;
    updateMenuProfiles = null;
    cleanup?.();
  }

  function dismissCurrentMode() {
    autoStartSuppressedKey = getChannelProfileKey();
    clearCurrentMode();
    publishProfileState(null);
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
    document.documentElement.appendChild(toast);
    let dismissTimer = null;
    let removed = false;
    let controller = null;

    function remove() {
      if (removed) return;
      removed = true;
      clearTimeout(dismissTimer);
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

  const THUMBNAIL_CORNER_ICONS = Object.freeze({
    "bottom-right": "cornerBottomRight",
    "bottom-left": "cornerBottomLeft",
    "top-left": "cornerTopLeft",
    "top-right": "cornerTopRight"
  });
  const THUMBNAIL_CORNER_LABELS = Object.freeze({
    "bottom-right": "bottom right corner",
    "bottom-left": "bottom left corner",
    "top-left": "top left corner",
    "top-right": "top right corner"
  });

  const THUMBNAIL_SIZE_SUMMARIES = Object.freeze({
    small: "Small · {corner}", medium: "Medium · {corner}", large: "Large · {corner}"
  });

  function createDefaultThumbnail() {
    return { enabled: false, crop: null,
      corner: core.DEFAULT_THUMBNAIL_CORNER, size: core.DEFAULT_THUMBNAIL_SIZE };
  }

  function createAutoStartMonitor() {
    let checkTimer;
    let followUpTimer;
    let checkInProgress = false;

    async function checkAutoStart() {
      checkTimer = undefined;
      if (teardown || startOperation || checkInProgress) return;
      let operation = null;

      const profileKey = getChannelProfileKey();
      if (autoStartSuppressedKey && profileKey !== autoStartSuppressedKey) {
        autoStartSuppressedKey = null;
      }
      if (!profileKey || profileKey === autoStartSuppressedKey) return;

      const video = findMainVideo();
      if (!video) return;

      checkInProgress = true;
      try {
        const result = await loadProfileStore(profileKey);
        if (!result.ok) return;
        const profileStore = result.store;
        if (
          teardown
          || startOperation
          || !video.isConnected
          || profileKey !== getChannelProfileKey()
          || !profileStore?.autoStart
        ) {
          return;
        }

        operation = beginStartOperation();
        if (!operation) return;
        startModeFromProfileStore(video, profileKey, profileStore);
      } catch (error) {
        console.error("Extension: automatic start failed.", error);
      } finally {
        if (operation) endStartOperation(operation);
        checkInProgress = false;
      }
    }

    function scheduleCheck(delay = 120, withFollowUp = true) {
      if (teardown || startOperation || checkInProgress) return;
      clearTimeout(checkTimer);
      checkTimer = setTimeout(checkAutoStart, delay);
      if (withFollowUp) {
        clearTimeout(followUpTimer);
        followUpTimer = setTimeout(checkAutoStart, 1200);
      }
    }

    function onNavigationChange() {
      scheduleCheck();
    }

    function onMediaReady(event) {
      if (event.target instanceof HTMLVideoElement) scheduleCheck();
    }

    const navigationApi = globalThis.navigation;
    navigationApi?.addEventListener("navigatesuccess", onNavigationChange);
    window.addEventListener("popstate", onNavigationChange);
    window.addEventListener("hashchange", onNavigationChange);
    document.addEventListener("loadedmetadata", onMediaReady, true);
    document.addEventListener("playing", onMediaReady, true);
    scheduleCheck(0, false);
  }

  async function loadProfileStore(profileKey) {
    if (!profileKey) return { ok: true, store: null };

    try {
      const stored = (await chrome.storage.local.get(profileKey))[profileKey];
      return { ok: true, store: normalizeProfileStore(stored) };
    } catch (error) {
      console.error("Extension: could not read saved profiles.", error);
      return { ok: false, store: null };
    }
  }

  async function getActionShortcut(fallback = "") {
    try {
      const response = await chrome.runtime.sendMessage({ type: "get-action-shortcut" });
      return response
        && typeof response.shortcut === "string"
        && response.shortcut.length <= 64
        ? response.shortcut
        : fallback;
    } catch {
      return fallback;
    }
  }

  function normalizeAriaKeyShortcut(shortcut) {
    const aliases = {
      Ctrl: "Control",
      MacCtrl: "Control",
      Command: "Meta",
      Option: "Alt",
      Search: "Meta"
    };
    return String(shortcut)
      .split("+")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => aliases[part] ?? part)
      .join("+");
  }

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
    const channel = (profileKey ?? "").replace(core.PROFILE_KEY_PREFIX, "");
    header.append(title, close);
    body.append(description, primaryAction);
    panel.append(header, body);
    const quickActions = document.createElement("div");
    quickActions.dataset.streamCropQuickActions = "";
    quickActions.append(menuToggle);
    controls.append(quickActions, panel);
    root.append(controls);
    (document.fullscreenElement || document.documentElement).append(root);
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

    // Twitch carries the same video into its mini player off the channel page; the controls hide
    // so nothing is drawn over it, and reappear on the player when the channel comes back.
    function setControlsOffChannel(offChannel) {
      const next = Boolean(offChannel);
      if (next === controlsOffChannel) return;
      controlsOffChannel = next;
      // A popover lives in the top layer, so hiding the root alone would leave the panel visible.
      if (next) setPanelOpen(false);
      root.hidden = next;
      if (!next) queuePosition();
    }

    // Pointer activity can reveal the collapsed trigger without opening the panel.
    function setControlsHidden(hidden) {
      controlsHidden = hidden && !panelOpen;
      controls.dataset.streamCropIdle = String(controlsHidden);
    }

    function isPointInsideRoot(x, y) {
      const box = root.getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    }

    function onDocumentPointer(event) {
      if (!controlsHidden || !isPointInsideRoot(event.clientX, event.clientY)) return;
      setControlsHidden(false);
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
    function onStorageChanged(changes, area) {
      if (area !== "local" || !changes[profileKey]) return;
      // A saved frame from another tab must be loaded before starting an edit.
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
          await startSavedMode(nextProfileKey, { openWhenMissing: false, requireAutoStart: true });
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
    // Keyboard focus must never land on a hidden trigger.
    events.listen(controls, "focusin", () => setControlsHidden(false));
    events.listen(window, "resize", queuePosition);
    events.listen(window, "scroll", queuePosition, true);
    events.listen(window.visualViewport, "resize", queuePosition);
    events.listen(window.visualViewport, "scroll", queuePosition);
    chrome.storage.onChanged.addListener(onStorageChanged);
    // The first frame creates the initial profile.
    const emptyProfileState = Object.freeze({
      channel,
      limit: MAX_PROFILES_PER_CHANNEL,
      activeProfileId: "",
      autoStart: false,
      busy: false,
      profiles: []
    });
    manageProfilesFromPanel = (message) => {
      if (isRuntimeMessage(message, "get-profile-state")) {
        return { ok: true, state: emptyProfileState };
      }
      // Selection stays in the video editor.
      if (isRuntimeMessage(message, "select-frame")) {
        onSelectFrame();
        return { ok: true, selecting: true };
      }
      return { ok: false, reason: "no-profile" };
    };
    revealCurrentMode = ({ expandMenu = true } = {}) => {
      setPanelOpen(expandMenu);
      setControlsHidden(!expandMenu);
      if (expandMenu) {
        menuSections?.show("");
        selectFrame.focus({ preventScroll: true });
      }
    };
    teardown = () => {
      active = false;
      stopReconnect();
      menuSections?.destroy();
      resizeObserver.disconnect();
      if (positionFrame !== null) cancelAnimationFrame(positionFrame);
      events.clear();
      chrome.storage.onChanged.removeListener(onStorageChanged);
      root.remove();
    };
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

  function startSelection(video, profileContext = null) {
    const thumbnailTarget = ["thumbnail", "secondaryThumbnail"].includes(profileContext?.target)
      ? profileContext.target : null;
    const editingThumbnail = Boolean(thumbnailTarget);
    const editingSecondaryThumbnail = thumbnailTarget === "secondaryThumbnail";
    const cropTitle = editingSecondaryThumbnail ? "Crop thumbnail B" : "Crop thumbnail A";
    const thumbnailTitle = editingSecondaryThumbnail ? "Thumbnail B" : "Thumbnail A";
    const thumbnailPreviewTitle = editingSecondaryThumbnail ? "Thumbnail B preview" : "Thumbnail A preview";
    const thumbnailSavedMessage = editingSecondaryThumbnail ? "Thumbnail B saved" : "Thumbnail A saved";
    const events = core.createEventScope();
    let videoRect = getVisibleVideoRect(video);
    const selectionProfileStore = normalizeProfileStore(profileContext?.profileStore);
    const cancelProfileStore = normalizeProfileStore(profileContext?.cancelProfileStore);
    const activeProfile = selectionProfileStore?.profiles.find(
      ({ id }) => id === selectionProfileStore.activeProfileId
    );
    const draftViewMode = activeProfile?.viewMode ?? "player";
    let keyboardBefore = null;
    let previewing = false;
    const undoStack = structuredClone(profileContext?.history?.undoStack ?? []);
    const redoStack = structuredClone(profileContext?.history?.redoStack ?? []);
    const selectionProfileKey = profileContext?.profileKey ?? getChannelProfileKey();
    const root = document.createElement("dialog");
    const stage = document.createElement("div");
    const editorHeader = document.createElement("header");
    const editorFooter = document.createElement("footer");
    const previewCanvas = document.createElement("canvas");
    const selectionSurface = document.createElement("div");
    const selection = document.createElement("div");
    const selectionResizeHandles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((direction) => {
      const handle = document.createElement("span");
      handle.dataset.streamCropSelectionResizeHandle = direction;
      handle.setAttribute("aria-hidden", "true");
      return handle;
    });
    const toolbar = document.createElement("div");
    const toolbarHeader = document.createElement("div");
    const selectionActions = document.createElement("div");
    const cancelSelectionButton = createButton("Cancel", "close", { iconOnly: true });
    const reselectSelectionButton = createButton("Redraw", "crop", { kind: "tertiary", iconOnly: true });
    const saveSelectionButton = createButton("Save", "check", { kind: "primary" });
    const previewButton = createButton("Preview frame", "eye", { iconOnly: true });
    const instructions = document.createElement("p");
    const editorTitle = document.createElement("h2");
    const editingProfile = document.createElement("p");
    const resultPreview = document.createElement("figure");
    const resultCaption = document.createElement("figcaption");
    const resultCanvas = document.createElement("canvas");
    const resultViewport = document.createElement("div");
    const historyTools = document.createElement("div");
    const undoButton = document.createElement("button");
    const keyboardHelp = document.createElement("p");
    const editorMessage = document.createElement("p");
    const selectionGeometry = document.createElement("p");
    const suspendedNotice = document.createElement("div");
    const suspendedMessage = document.createElement("p");
    const closeSuspendedSelection = createButton("Close", "close");

    root.id = ROOT_ID;
    root.dataset.streamCropFrameEditor = "";
    if (editingThumbnail) root.dataset.streamCropThumbnailEditor = thumbnailTarget;
    root.dataset.streamCropPreviewing = "false";
    stage.dataset.streamCropEditorStage = "";
    editorHeader.dataset.streamCropEditorHeader = "";
    editorFooter.dataset.streamCropEditorFooter = "";
    root.lang = resolvedUILanguage;
    root.setAttribute("closedby", "none");
    root.setAttribute("aria-label", t(editingThumbnail ? cropTitle : "Edit frame"));
    root.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z Control+Shift+Z Meta+Shift+Z Control+Enter Meta+Enter Escape");
    previewCanvas.dataset.streamCropSelectionPreview = "";
    previewCanvas.setAttribute("aria-hidden", "true");
    selectionSurface.dataset.streamCropSelectionSurface = "";
    selectionSurface.tabIndex = 0;
    selectionSurface.setAttribute("role", "group");
    selectionSurface.setAttribute("aria-label", t("Video selection area"));
    selectionSurface.setAttribute("aria-keyshortcuts", "Enter");
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-label", t(editingThumbnail ? thumbnailTitle : "Crop preview"));
    toolbar.dataset.streamCropSelectionToolbar = "";
    toolbar.id = `${ROOT_ID}_frame_preview`;
    toolbar.inert = true;
    toolbar.setAttribute("aria-hidden", "true");
    toolbarHeader.dataset.streamCropSelectionHeader = "";
    selectionActions.dataset.streamCropSelectionActions = "";
    instructions.dataset.streamCropSelectionHint = "";
    instructions.id = `${ROOT_ID}_selection_instructions`;
    selectionSurface.setAttribute("aria-describedby", instructions.id);
    root.setAttribute("aria-describedby", instructions.id);
    selection.dataset.streamCropSelectionFrame = "";
    selection.tabIndex = 0;
    selection.setAttribute("role", "group");
    selection.setAttribute(
      "aria-label",
      t("Area selected")
    );
    selection.setAttribute(
      "aria-keyshortcuts",
      "ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown"
    );
    suspendedNotice.dataset.streamCropSuspended = "";
    suspendedNotice.hidden = true;
    suspendedNotice.setAttribute("role", "status");
    suspendedNotice.setAttribute("aria-live", "polite");
    suspendedMessage.textContent = t("Waiting for the Twitch video to reconnect…");
    selection.hidden = true;

    cancelSelectionButton.setAttribute("aria-keyshortcuts", "Escape");
    reselectSelectionButton.dataset.streamCropSelectionAction = "new";
    reselectSelectionButton.hidden = true;
    saveSelectionButton.disabled = true;
    saveSelectionButton.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
    selection.append(...selectionResizeHandles);
    instructions.textContent = t("Drag on the video or press Enter to select an area.");
    instructions.setAttribute("aria-live", "polite");
    editorTitle.textContent = t(editingThumbnail ? cropTitle : "Frame");
    editingProfile.dataset.streamCropEditingProfile = "";
    editingProfile.textContent = activeProfile?.name ?? t("Default");
    editingProfile.title = t("Editing {name}", { name: editingProfile.textContent });
    resultPreview.dataset.streamCropResultPreview = "";
    resultCaption.textContent = t(editingThumbnail ? thumbnailTitle : "Crop preview");
    resultCanvas.dataset.streamCropResultCanvas = "";
    resultCanvas.setAttribute("role", "img");
    resultCanvas.setAttribute("aria-label", t(editingThumbnail ? thumbnailTitle : "Crop preview"));
    resultViewport.dataset.streamCropResultViewport = "";
    resultViewport.append(resultCanvas);
    resultPreview.append(resultCaption, resultViewport);
    historyTools.dataset.streamCropSelectionHistory = "";
    undoButton.type = "button";
    undoButton.dataset.streamCropHistory = "undo";
    undoButton.dataset.streamCropButton = "tertiary";
    undoButton.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z");
    setButtonContent(undoButton, t("Undo"), "undo", { iconOnly: true });
    undoButton.disabled = true;
    historyTools.append(undoButton, reselectSelectionButton);
    keyboardHelp.dataset.streamCropEditorKeyboardHelp = "";
    keyboardHelp.dataset.streamCropVisuallyHidden = "";
    keyboardHelp.id = `${ROOT_ID}_selection_keyboard`;
    keyboardHelp.textContent = [
      t("Draw outside the crop or use Redraw to start over."),
      t("Arrows move 1 px. Shift + arrows resize. Control or Command moves 10 px."),
      t("Press Control or Command + Z to undo, or Control or Command + Shift + Z to redo. Press Control or Command + Enter to save, or Escape to cancel.")
    ].join(" ");
    selection.setAttribute("aria-describedby", `${instructions.id} ${keyboardHelp.id}`);
    selectionGeometry.dataset.streamCropSelectionGeometry = "";
    selectionGeometry.dataset.streamCropVisuallyHidden = "";
    selectionGeometry.style.visibility = "hidden";
    editorMessage.dataset.streamCropEditorMessage = "";
    editorMessage.setAttribute("role", "status");
    editorMessage.setAttribute("aria-live", "polite");
    previewButton.dataset.streamCropPreviewToggle = "";
    previewButton.setAttribute("aria-controls", toolbar.id);
    previewButton.setAttribute("aria-expanded", "false");
    previewButton.disabled = true;
    selectionActions.append(cancelSelectionButton, previewButton, saveSelectionButton);
    toolbarHeader.append(editorTitle, editingProfile);
    editorHeader.append(toolbarHeader, historyTools);
    toolbar.append(resultPreview);
    editorFooter.append(instructions, selectionGeometry, keyboardHelp, editorMessage, selectionActions);
    suspendedNotice.append(suspendedMessage, closeSuspendedSelection);
    root.append(
      editorHeader,
      stage,
      previewCanvas,
      selectionSurface,
      selection,
      toolbar,
      editorFooter,
      suspendedNotice
    );
    document.documentElement.appendChild(root);
    root.showModal();

    let pointerInteraction = null;
    let currentBox = null;
    let toolbarPositionFrame = null;
    let previewFrameCallback = null;
    let previewFrameType = null;
    let selectionSuspended = false;
    let saving = false;
    const previewContext = previewCanvas.getContext("2d", { alpha: false });
    const resultContext = resultCanvas.getContext("2d", { alpha: false });

    function getEditorVideoRect() {
      const bounds = stage.getBoundingClientRect();
      const aspect = video.videoWidth / video.videoHeight || 16 / 9;
      const inset = matchMedia("(pointer: coarse)").matches ? 40 : 24;
      const availableHeight = Math.max(1, bounds.height - inset * 2);
      const width = Math.min(Math.max(1, bounds.width - inset * 2), availableHeight * aspect);
      const height = width / aspect;
      return { left: bounds.left + (bounds.width - width) / 2,
        top: bounds.top + inset + (availableHeight - height) / 2, width, height };
    }

    function getPreviewTargetRect() {
      return draftViewMode === "fullscreen"
        ? { width: window.innerWidth, height: window.innerHeight }
        : video.getBoundingClientRect();
    }

    function getThumbnailPreviewDimensions(crop = activeProfile?.[thumbnailTarget]?.crop) {
      const target = getPreviewTargetRect();
      const index = editingSecondaryThumbnail ? 1 : 0;
      const thumbnails = [activeProfile?.thumbnail, activeProfile?.secondaryThumbnail];
      thumbnails[index] = { ...thumbnails[index], enabled: true, crop };
      return getVideoThumbnailLayout(video, thumbnails,
        { width: target.width, height: target.height, topRightInset: profileContext?.thumbnailTopInset ?? 12 },
        profileContext?.thumbnailPlacement)[index];
    }

    function syncResultPreviewBounds() {
      const target = getPreviewTargetRect();
      const bounds = resultViewport.getBoundingClientRect();
      const aspect = target.width / target.height || 16 / 9;
      const thumbnail = editingThumbnail ? getThumbnailPreviewDimensions(getCurrentSelectionCrop()) : null;
      const displayWidth = thumbnail?.width ?? Math.min(bounds.width, bounds.height * aspect);
      const displayHeight = thumbnail?.height ?? displayWidth / aspect;
      resultCanvas.style.width = `${displayWidth}px`;
      resultCanvas.style.height = `${displayHeight}px`;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(displayWidth * scale));
      const height = Math.max(1, Math.round(displayHeight * scale));
      if (resultCanvas.width !== width) resultCanvas.width = width;
      if (resultCanvas.height !== height) resultCanvas.height = height;
    }

    function drawResultPreview() {
      if (!previewing) return;
      drawCropFrame(resultCanvas, resultContext, video, getCurrentSelectionCrop(), 1, "contain");
    }

    function getDraft() {
      return { crop: getCurrentSelectionCrop() };
    }

    function syncEditorControls() {
      const crop = getCurrentSelectionCrop();
      resultCanvas.setAttribute("aria-hidden", String(!crop));
      previewButton.disabled = saving || !crop || Boolean(pointerInteraction);
      undoButton.disabled = saving || !undoStack.length;
    }

    function setPreviewMode(value, { focus = true } = {}) {
      if (saving || selectionSuspended || pointerInteraction) return;
      finishKeyboardInteraction();
      previewing = Boolean(value && getCurrentSelectionCrop());
      root.dataset.streamCropPreviewing = String(previewing);
      toolbar.inert = !previewing;
      toolbar.setAttribute("aria-hidden", String(!previewing));
      selection.inert = selectionSurface.inert = previewing;
      selection.setAttribute("aria-hidden", String(previewing || !currentBox));
      selectionSurface.setAttribute("aria-hidden", String(previewing));
      selectionGeometry.style.visibility = previewing || !currentBox ? "hidden" : "visible";
      historyTools.hidden = previewing;
      historyTools.inert = previewing;
      historyTools.setAttribute("aria-hidden", String(previewing));
      previewButton.setAttribute("aria-expanded", String(previewing));
      setButtonContent(previewButton, t(previewing ? "Adjust crop" : "Preview frame"), previewing ? "crop" : "eye", { iconOnly: true });
      editorTitle.textContent = t(editingThumbnail
        ? (previewing ? thumbnailPreviewTitle : cropTitle)
        : (previewing ? "Frame preview" : "Frame"));
      setSelectionReady(Boolean(currentBox));
      onViewportChange();
      if (focus) (previewing ? previewButton : currentBox ? selection : selectionSurface).focus({ preventScroll: true });
    }

    function togglePreview() { setPreviewMode(!previewing); }

    function rememberChange(before) {
      if (JSON.stringify(before) === JSON.stringify(getDraft())) return;
      undoStack.push(before);
      if (undoStack.length > 40) undoStack.shift();
      redoStack.length = 0;
      editorMessage.textContent = t("Unsaved changes");
      delete editorMessage.dataset.streamCropTone;
      syncEditorControls();
    }

    function restoreDraft(snapshot) {
      previewCrop(snapshot.crop);
      syncEditorControls();
      drawResultPreview();
    }

    function changeHistory(redo = false) {
      if (previewing) setPreviewMode(false);
      finishKeyboardInteraction();
      if (saving || selectionSuspended || pointerInteraction) return;
      const from = redo ? redoStack : undoStack;
      if (!from.length) return;
      (redo ? undoStack : redoStack).push(getDraft());
      restoreDraft(from.pop());
      editorMessage.textContent = t(redo ? "Change redone" : "Change undone");
    }

    function syncSelectionPreviewBounds() {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(videoRect.width * scale));
      const height = Math.max(1, Math.round(videoRect.height * scale));
      if (previewCanvas.width !== width) previewCanvas.width = width;
      if (previewCanvas.height !== height) previewCanvas.height = height;
      Object.assign(previewCanvas.style, {
        left: `${videoRect.left}px`,
        top: `${videoRect.top}px`,
        width: `${videoRect.width}px`,
        height: `${videoRect.height}px`
      });
      Object.assign(selectionSurface.style, {
        left: `${videoRect.left}px`,
        top: `${videoRect.top}px`,
        width: `${videoRect.width}px`,
        height: `${videoRect.height}px`
      });
    }

    function drawReferenceFrame() {
      if (previewContext && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        try {
          previewContext.drawImage(video, 0, 0, previewCanvas.width, previewCanvas.height);
        } catch {
          // Retry next frame while Twitch replaces the video source.
        }
      }
    }

    function drawSelectionPreview() {
      if (!root.isConnected) return;
      if (previewing) drawResultPreview();
      else drawReferenceFrame();
      if (typeof video.requestVideoFrameCallback === "function") {
        previewFrameType = "video";
        previewFrameCallback = video.requestVideoFrameCallback(drawSelectionPreview);
      } else {
        previewFrameType = "animation";
        previewFrameCallback = requestAnimationFrame(drawSelectionPreview);
      }
    }

    function cancelSelectionPreview() {
      if (previewFrameCallback === null) return;
      if (previewFrameType === "video") {
        video.cancelVideoFrameCallback?.(previewFrameCallback);
      } else {
        cancelAnimationFrame(previewFrameCallback);
      }
      previewFrameCallback = null;
      previewFrameType = null;
    }

    function positionToolbar() {
      toolbarPositionFrame = null;
      onViewportChange();
    }

    function queueToolbarPosition() {
      if (toolbarPositionFrame !== null) cancelAnimationFrame(toolbarPositionFrame);
      toolbarPositionFrame = requestAnimationFrame(positionToolbar);
    }

    function onViewportChange() {
      syncResultPreviewBounds();
      const nextRect = getEditorVideoRect();
      if (["left", "top", "width", "height"].every((key) => Math.abs(nextRect[key] - videoRect[key]) < 0.01)) {
        syncEditorControls();
        drawResultPreview();
        return;
      }
      const selectedCrop = getCurrentSelectionCrop();
      if (pointerInteraction) {
        // Keep the accumulated source-space delta when the editor changes size or position.
        const { startPoint, lastPoint } = pointerInteraction;
        startPoint.x = lastPoint.x - (lastPoint.x - startPoint.x) / videoRect.width * nextRect.width;
        startPoint.y = lastPoint.y - (lastPoint.y - startPoint.y) / videoRect.height * nextRect.height;
      }
      videoRect = nextRect;
      syncSelectionPreviewBounds();
      drawReferenceFrame();
      if (selectedCrop) {
        previewCrop(selectedCrop, { ready: pointerInteraction?.type !== "draw" });
      } else {
        clearSelectionBox();
      }
      drawResultPreview();
    }

    function setSelectionReady(ready) {
      selection.dataset.streamCropSelectionReady = String(ready);
      saveSelectionButton.disabled = !ready || saving || Boolean(pointerInteraction);
      reselectSelectionButton.hidden = !ready;
      selectionSurface.tabIndex = ready ? -1 : 0;
      reselectSelectionButton.disabled = saving || Boolean(pointerInteraction);
      syncEditorControls();
      const nextInstructions = t(
        previewing
          ? (editingThumbnail ? "Preview the crop at the thumbnail’s display size." : "Check the frame before saving.")
          : ready
          ? "Drag the crop to move it or an edge to resize it."
          : pointerInteraction?.type === "draw"
            ? "Release to select."
            : "Drag on the video or press Enter to select an area."
      );
      if (instructions.textContent !== nextInstructions) {
        instructions.textContent = nextInstructions;
      }
    }

    function setSelectionBox(box, { ready = false } = {}) {
      currentBox = box;
      selection.tabIndex = 0;
      selection.hidden = false;
      selection.setAttribute("aria-hidden", String(previewing));
      Object.assign(selection.style, {
        left: `${currentBox.left}px`,
        top: `${currentBox.top}px`,
        width: `${currentBox.width}px`,
        height: `${currentBox.height}px`
      });
      positionSelectionHandles();
      updateSelectionDescription();
      setSelectionReady(ready);
      drawResultPreview();
    }

    function clearSelectionBox() {
      const hadFocus = selection.contains(document.activeElement);
      currentBox = null;
      selection.hidden = true;
      selectionGeometry.style.visibility = "hidden";
      selection.tabIndex = -1;
      setSelectionReady(false);
      // Hiding the focused frame drops focus to the page, muting the editor keys mid-draw.
      if (hadFocus) selectionSurface.focus({ preventScroll: true });
      drawResultPreview();
    }

    function setSuggestedSelectionBox() {
      const minimum = getMinimumSelectionDimensions();
      const target = editingThumbnail ? getThumbnailPreviewDimensions() : getPreviewTargetRect();
      const aspect = target.width / target.height || 16 / 9;
      const width = Math.min(videoRect.width, videoRect.height * aspect,
        Math.max(minimum.width, videoRect.width * 0.22, minimum.height * aspect));
      const height = width / aspect;
      setSelectionBox({
        left: videoRect.left + (videoRect.width - width) / 2,
        top: videoRect.top + (videoRect.height - height) / 2,
        width,
        height
      }, { ready: true });
      selection.tabIndex = 0;
    }

    function previewCrop(crop, { ready = true } = {}) {
      const normalized = normalizeCrop(crop);
      if (!normalized) {
        clearSelectionBox();
        return;
      }
      setSelectionBox({
        left: videoRect.left + normalized.x * videoRect.width,
        top: videoRect.top + normalized.y * videoRect.height,
        width: normalized.width * videoRect.width,
        height: normalized.height * videoRect.height
      }, { ready });
    }

    function getCurrentSelectionCrop() {
      if (!currentBox || currentBox.width <= 0 || currentBox.height <= 0) return null;
      return normalizeCrop({
        x: (currentBox.left - videoRect.left) / videoRect.width,
        y: (currentBox.top - videoRect.top) / videoRect.height,
        width: currentBox.width / videoRect.width,
        height: currentBox.height / videoRect.height
      });
    }

    videoRect = getEditorVideoRect();
    syncSelectionPreviewBounds();
    syncResultPreviewBounds();
    queueToolbarPosition();
    drawSelectionPreview();
    previewCrop(profileContext?.draft ? profileContext.draft.crop : profileContext?.initialCrop);
    if (profileContext?.saveFailed) {
      editorMessage.textContent = t("Could not save the frame.");
      editorMessage.dataset.streamCropTone = "error";
    }
    setPreviewMode(Boolean(profileContext?.previewing));

    function returnToCrop(store, message = "") {
      const profile = store?.profiles.find(({ id }) => id === store.activeProfileId);
      if (!profile) return;
      clearCurrentMode();
      startCrop(findMainVideo() || video, profile.crop, profile, selectionProfileKey, store,
        { persistOnStart: false, focusAfterEdit: true, message,
          thumbnailPlacement: profileContext?.thumbnailPlacement,
          menuOpen: Boolean(profileContext?.returnMenuView), menuView: profileContext?.returnMenuView });
    }

    function setSaving(value) {
      saving = value;
      root.setAttribute("aria-busy", String(value));
      cancelSelectionButton.disabled = value;
      closeSuspendedSelection.disabled = value;
      selection.inert = value || selectionSuspended || previewing;
      selectionSurface.inert = value || selectionSuspended || previewing;
      setButtonContent(saveSelectionButton, t(value ? "Saving…" : "Save"), "check");
      setSelectionReady(Boolean(currentBox));
    }

    async function confirmSelection() {
      const crop = getCurrentSelectionCrop();
      if (!crop || saving || selectionSuspended || pointerInteraction) return;
      const profile = editingThumbnail
        ? core.updateProfileThumbnailCrop(activeProfile, thumbnailTarget, crop)
        : normalizeProfile({ ...activeProfile, crop, zoom: 1, fitMode: "contain", viewMode: draftViewMode });
      const store = selectionProfileStore ? structuredClone(selectionProfileStore) : createProfileStore(profile);
      Object.assign(store.profiles.find(({ id }) => id === store.activeProfileId), profile);
      setSaving(true);
      editorMessage.textContent = t("Saving…");
      delete editorMessage.dataset.streamCropTone;
      const writeEpoch = getProfileWriteEpoch(selectionProfileKey);
      try {
        if (selectionProfileKey) {
          const written = await enqueueProfileWrite(selectionProfileKey, async () => {
            if (!root.isConnected || writeEpoch !== getProfileWriteEpoch(selectionProfileKey)) return false;
            await writeProfileValue(selectionProfileKey, store);
            return true;
          });
          if (!written) return;
        }
        if (!root.isConnected) return;
        if (getChannelProfileKey() !== selectionProfileKey) {
          clearCurrentMode();
          await startSavedMode(getChannelProfileKey(), { openWhenMissing: false, requireAutoStart: true });
        } else {
          returnToCrop(store, editingThumbnail ? thumbnailSavedMessage : "Frame saved");
        }
      } catch {
        if (!root.isConnected) return;
        setSaving(false);
        editorMessage.textContent = t(editingSecondaryThumbnail
          ? "Could not save thumbnail B." : editingThumbnail
            ? "Could not save thumbnail A." : "Could not save the frame.");
        editorMessage.dataset.streamCropTone = "error";
        saveSelectionButton.focus({ preventScroll: true });
      }
    }

    function resetSelection() {
      if (saving || selectionSuspended) return;
      const before = getDraft();
      clearSelectionBox();
      rememberChange(before);
      selectionSurface.focus({ preventScroll: true });
    }

    function cancelSelection() {
      if (saving) return;
      const profileStoreToRestore = cancelProfileStore ?? selectionProfileStore;
      if (profileContext?.restoreOnCancel && profileStoreToRestore) {
        returnToCrop(profileStoreToRestore, "Changes discarded");
      } else if (profileContext?.returnToControls && getChannelProfileKey() === selectionProfileKey) {
        clearCurrentMode();
        startEmptyControls(findMainVideo() || video, selectionProfileKey);
      } else {
        dismissCurrentMode();
      }
    }

    async function reconnectSelection(nextVideo, nextProfileKey, { profileChanged }) {
      if (saving) return false;
      finishKeyboardInteraction();
      if (!profileChanged) {
        const reconnectContext = {
          ...profileContext,
          profileStore: selectionProfileStore,
          profileKey: selectionProfileKey,
          draft: getDraft(),
          previewing,
          history: { undoStack, redoStack },
          saveFailed: editorMessage.dataset.streamCropTone === "error"
        };
        clearCurrentMode();
        startSelection(nextVideo, reconnectContext);
        return;
      }

      clearCurrentMode();
      await startSavedMode(nextProfileKey, { openWhenMissing: false, requireAutoStart: true });
    }

    function setSelectionSuspended(suspended) {
      finishKeyboardInteraction();
      selectionSuspended = Boolean(suspended);
      if (selectionSuspended && pointerInteraction) {
        const { pointerId, before } = pointerInteraction;
        pointerInteraction = null;
        if (root.hasPointerCapture(pointerId)) root.releasePointerCapture(pointerId);
        delete root.dataset.streamCropSelectionInteraction;
        restoreDraft(before);
      }
      root.dataset.streamCropSuspendedState = String(selectionSuspended);
      toolbar.inert = selectionSuspended || !previewing;
      editorHeader.inert = selectionSuspended;
      editorFooter.inert = selectionSuspended;
      selection.inert = selectionSuspended || saving || previewing;
      selectionSurface.inert = selectionSuspended || saving || previewing;
      suspendedNotice.hidden = !selectionSuspended;
      if (selectionSuspended) {
        closeSuspendedSelection.focus({ preventScroll: true });
      } else {
        (previewing ? previewButton : currentBox ? selection : selectionSurface).focus({ preventScroll: true });
      }
    }

    const coarsePointer = matchMedia("(pointer: coarse)").matches;
    const selectionStartTolerance = coarsePointer ? 16 : 10;
    const drawStartThreshold = coarsePointer ? 10 : 6;

    function getMinimumSelectionDimensions() {
      return {
        width: Math.max(videoRect.width * 0.01, videoRect.width / (video.videoWidth || 1)),
        height: Math.max(videoRect.height * 0.01, videoRect.height / (video.videoHeight || 1))
      };
    }

    function getDrawnSelectionBox(startPoint, x, y) {
      return {
        left: Math.min(startPoint.x, x),
        top: Math.min(startPoint.y, y),
        width: Math.abs(x - startPoint.x),
        height: Math.abs(y - startPoint.y)
      };
    }

    function positionSelectionHandles() {
      const size = matchMedia("(pointer: coarse)").matches ? 44 : 36;
      // Limit overlap so small crops still have an interior that can be dragged.
      const width = Math.min(size, currentBox.width / 2);
      const height = Math.min(size, currentBox.height / 2);
      for (const handle of selectionResizeHandles) {
        const direction = handle.dataset.streamCropSelectionResizeHandle;
        const x = currentBox.left + currentBox.width
          * (direction.includes("w") ? 0 : direction.includes("e") ? 1 : 0.5);
        const y = currentBox.top + currentBox.height
          * (direction.includes("n") ? 0 : direction.includes("s") ? 1 : 0.5);
        const left = clamp(x - width / 2, videoRect.left, videoRect.left + videoRect.width - width);
        const top = clamp(y - height / 2, videoRect.top, videoRect.top + videoRect.height - height);
        Object.assign(handle.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
        handle.style.setProperty("--sc-grip-x", `${clamp(x, videoRect.left + 4, videoRect.left + videoRect.width - 4) - left}px`);
        handle.style.setProperty("--sc-grip-y", `${clamp(y, videoRect.top + 4, videoRect.top + videoRect.height - 4) - top}px`);
      }
    }

    function updateSelectionDescription() {
      const sourceScaleX = video.videoWidth ? video.videoWidth / videoRect.width : 1;
      const sourceScaleY = video.videoHeight ? video.videoHeight / videoRect.height : 1;
      const width = Math.round(currentBox.width * sourceScaleX);
      const height = Math.round(currentBox.height * sourceScaleY);
      const x = Math.round((currentBox.left - videoRect.left) / videoRect.width * 100);
      const y = Math.round((currentBox.top - videoRect.top) / videoRect.height * 100);
      selectionGeometry.textContent = t("Position {x}%, {y}% · {width} × {height} px", { x, y, width, height });
      selectionGeometry.style.visibility = previewing ? "hidden" : "visible";
      selection.setAttribute("aria-description", t(
        "Crop of {width} by {height} pixels, {x} percent from the left and {y} percent from the top.",
        { x, y, width, height }
      ));
    }

    function onPointerDown(event) {
      if (
        saving
        || previewing
        || selectionSuspended
        || pointerInteraction
        || event.isPrimary === false
        || event.button !== 0
        || editorHeader.contains(event.target)
        || editorFooter.contains(event.target)
        || toolbar.contains(event.target)
        || suspendedNotice.contains(event.target)
      ) return;
      finishKeyboardInteraction();
      const resizeHandleCandidate = event.target.closest?.(
        "[data-stream-crop-selection-resize-handle]"
      );
      const resizeHandle = selectionResizeHandles.includes(resizeHandleCandidate)
        ? resizeHandleCandidate
        : null;
      const isNearVideo = event.clientX >= videoRect.left - selectionStartTolerance
        && event.clientX <= videoRect.left + videoRect.width + selectionStartTolerance
        && event.clientY >= videoRect.top - selectionStartTolerance
        && event.clientY <= videoRect.top + videoRect.height + selectionStartTolerance;
      if (!resizeHandle && !isNearVideo) return;

      const point = {
        x: clamp(event.clientX, videoRect.left, videoRect.left + videoRect.width),
        y: clamp(event.clientY, videoRect.top, videoRect.top + videoRect.height)
      };
      const originCrop = getCurrentSelectionCrop();
      pointerInteraction = {
        type: resizeHandle && originCrop ? "resize"
          : originCrop && selection.contains(event.target) ? "move" : "draw",
        pointerId: event.pointerId,
        direction: resizeHandle?.dataset.streamCropSelectionResizeHandle,
        startPoint: { x: event.clientX, y: event.clientY },
        lastPoint: { x: event.clientX, y: event.clientY },
        drawOrigin: { x: (point.x - videoRect.left) / videoRect.width,
          y: (point.y - videoRect.top) / videoRect.height },
        originCrop,
        started: false
      };
      pointerInteraction.before = getDraft();
      if (pointerInteraction.type === "draw") {
        pointerInteraction.startPoint = point;
      } else {
        root.dataset.streamCropSelectionInteraction = pointerInteraction.type;
      }
      setSelectionReady(Boolean(currentBox));
      root.setPointerCapture(event.pointerId);
      event.preventDefault();
    }

    function onPointerMove(event) {
      if (saving || selectionSuspended || !pointerInteraction || event.pointerId !== pointerInteraction.pointerId) return;
      const { originCrop, direction, startPoint, drawOrigin } = pointerInteraction;
      pointerInteraction.lastPoint = { x: event.clientX, y: event.clientY };
      const deltaX = event.clientX - startPoint.x;
      const deltaY = event.clientY - startPoint.y;
      if (pointerInteraction.type === "draw") {
        if (!pointerInteraction.started) {
          if (Math.hypot(deltaX, deltaY) < drawStartThreshold) return;
          pointerInteraction.started = true;
          root.dataset.streamCropSelectionInteraction = "draw";
          clearSelectionBox();
        }
        const start = { x: videoRect.left + drawOrigin.x * videoRect.width,
          y: videoRect.top + drawOrigin.y * videoRect.height };
        setSelectionBox(getDrawnSelectionBox(start,
          clamp(start.x + deltaX, videoRect.left, videoRect.left + videoRect.width),
          clamp(start.y + deltaY, videoRect.top, videoRect.top + videoRect.height)));
      } else if (pointerInteraction.type === "move") {
        previewCrop({ ...originCrop,
          x: clamp(originCrop.x + deltaX / videoRect.width, 0, 1 - originCrop.width),
          y: clamp(originCrop.y + deltaY / videoRect.height, 0, 1 - originCrop.height) });
      } else {
        previewCrop(core.resizeSelectionCrop(originCrop, direction,
          deltaX / videoRect.width, deltaY / videoRect.height));
      }
    }

    function finishPointerInteraction(event) {
      if (!pointerInteraction || event.pointerId !== pointerInteraction.pointerId) return null;
      const completedInteraction = pointerInteraction;
      pointerInteraction = null;
      delete root.dataset.streamCropSelectionInteraction;
      if (root.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId);
      return completedInteraction;
    }

    function onPointerUp(event) {
      const completedInteraction = finishPointerInteraction(event);
      if (!completedInteraction) return;
      const minimum = getMinimumSelectionDimensions();
      // A slip too small to be a crop restores the previous one instead of clearing it.
      if (
        !currentBox
        || currentBox.width < minimum.width - 0.01
        || currentBox.height < minimum.height - 0.01
      ) {
        restoreDraft(completedInteraction.before);
      } else {
        setSelectionBox(currentBox, { ready: true });
      }
      rememberChange(completedInteraction.before);
      (currentBox ? selection : selectionSurface).focus({ preventScroll: true });
    }

    function onPointerCancel(event) {
      const cancelledInteraction = finishPointerInteraction(event);
      if (!cancelledInteraction) return;
      restoreDraft(cancelledInteraction.before);
      (currentBox ? selection : selectionSurface).focus({ preventScroll: true });
    }

    function adjustSelectionWithKeyboard(event) {
      if (event.target !== selection || !currentBox || previewing || saving || selectionSuspended || pointerInteraction || event.altKey) return false;
      const direction = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1]
      }[event.key];
      if (!direction) return false;

      const step = event.ctrlKey || event.metaKey ? 10 : 1;
      keyboardBefore ??= getDraft();
      const crop = getCurrentSelectionCrop();
      const dx = direction[0] * step / (video.videoWidth || videoRect.width);
      const dy = direction[1] * step / (video.videoHeight || videoRect.height);
      if (event.shiftKey) {
        previewCrop(core.resizeSelectionCrop(crop, direction[0] ? "e" : "s", dx, dy));
      } else {
        previewCrop({ ...crop, x: clamp(crop.x + dx, 0, 1 - crop.width),
          y: clamp(crop.y + dy, 0, 1 - crop.height) });
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      return true;
    }

    function finishKeyboardInteraction() {
      if (!keyboardBefore) return;
      const before = keyboardBefore;
      keyboardBefore = null;
      rememberChange(before);
    }

    function onKeyUp(event) {
      if (event.key.startsWith("Arrow")) finishKeyboardInteraction();
    }

    function onKeyDown(event) {
      if (event.key === "Escape" && pointerInteraction) {
        event.preventDefault();
        event.stopImmediatePropagation();
        onPointerCancel({ pointerId: pointerInteraction.pointerId });
        return;
      }
      if (!event.key.startsWith("Arrow")) finishKeyboardInteraction();
      if (saving) {
        if (event.key === "Escape") event.preventDefault();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.stopImmediatePropagation();
        changeHistory(event.shiftKey);
        return;
      }
      if (
        event.target === selectionSurface && !currentBox && !selectionSuspended
        && event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const before = getDraft();
        setSuggestedSelectionBox();
        rememberChange(before);
        selection.focus({ preventScroll: true });
        return;
      }
      if (adjustSelectionWithKeyboard(event)) return;
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !saveSelectionButton.disabled) {
        event.preventDefault();
        event.stopImmediatePropagation();
        confirmSelection();
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (previewing) setPreviewMode(false);
      else cancelSelection();
    }

    function onDialogCancel(event) {
      event.preventDefault();
      if (previewing) setPreviewMode(false);
      else cancelSelection();
    }

    function onSelectionStorageChanged(changes, areaName) {
      if (areaName !== "local" || !selectionProfileKey) return;
      const profileChange = changes[selectionProfileKey];
      if (!profileChange) return;
      const fingerprint = getProfileChangeFingerprint(profileChange.newValue);
      if (consumeOwnProfileWrite(selectionProfileKey, fingerprint)) return;
      void beginProfileConflictRecovery(selectionProfileKey, profileChange.newValue);
      autoStartSuppressedKey = selectionProfileKey;
      showPageToast(t("Reopen Reframe to load the profiles changed in another tab."), {
        duration: 4800
      });
      clearCurrentMode();
    }

    function onUndoClick() { changeHistory(); }
    const editorResizeObserver = new ResizeObserver(queueToolbarPosition);
    editorResizeObserver.observe(stage);
    editorResizeObserver.observe(video);
    editorResizeObserver.observe(resultCanvas);
    events.listen(previewButton, "click", togglePreview);
    events.listen(undoButton, "click", onUndoClick);
    events.listen(cancelSelectionButton, "click", cancelSelection);
    events.listen(reselectSelectionButton, "click", resetSelection);
    events.listen(saveSelectionButton, "click", confirmSelection);
    events.listen(closeSuspendedSelection, "click", cancelSelection);
    events.listen(root, "pointerdown", onPointerDown);
    events.listen(root, "pointermove", onPointerMove);
    events.listen(root, "pointerup", onPointerUp);
    events.listen(root, "pointercancel", onPointerCancel);
    events.listen(root, "lostpointercapture", onPointerCancel);
    events.listen(root, "keyup", onKeyUp);
    events.listen(selection, "blur", finishKeyboardInteraction);
    events.listen(window, "blur", finishKeyboardInteraction);
    events.listen(root, "keydown", onKeyDown);
    events.listen(root, "cancel", onDialogCancel);
    events.listen(window, "resize", onViewportChange);
    events.listen(video, "resize", onViewportChange);
    events.listen(window.visualViewport, "resize", onViewportChange);
    chrome.storage.onChanged.addListener(onSelectionStorageChanged);
    const stopAutoReconnect = createAutoReconnectMonitor({
      video,
      profileKey: selectionProfileKey,
      onReconnect: reconnectSelection,
      setSuspended: setSelectionSuspended,
      // The editor is a modal over the whole page, so leaving the channel holds it instead of
      // hiding it: the draft stays reachable behind the Close button.
      setOffChannel: setSelectionSuspended
    });
    // The frame editor owns profile writes until selection ends.
    manageProfilesFromPanel = () => ({ ok: false, reason: "selecting" });
    revealCurrentMode = () => {
      queueToolbarPosition();
      (selectionSuspended
        ? closeSuspendedSelection
        : previewing ? previewButton : currentBox
          ? selection
          : selectionSurface
      ).focus({ preventScroll: true });
    };

    teardown = () => {
      stopAutoReconnect();
      editorResizeObserver.disconnect();
      cancelSelectionPreview();
      if (toolbarPositionFrame !== null) cancelAnimationFrame(toolbarPositionFrame);
      events.clear();
      chrome.storage.onChanged.removeListener(onSelectionStorageChanged);
      if (root.open) root.close();
      root.remove();
    };
  }

  function startCrop(
    video,
    selectedCrop,
    savedProfile = {},
    savedProfileKey = getChannelProfileKey(),
    savedProfileStore = null,
    modeOptions = {}
  ) {
    const events = core.createEventScope();
    const crop = normalizeCrop(selectedCrop);
    if (!crop) {
      startEmptyControls(video, savedProfileKey);
      return;
    }

    const initialProfile = normalizeProfile({ ...savedProfile, crop }) ?? normalizeProfile({ crop });
    const profileStore = normalizeProfileStore(savedProfileStore) ?? createProfileStore(initialProfile);
    let activeProfileId = profileStore.activeProfileId;
    const activeStoredProfile = profileStore.profiles.find(({ id }) => id === activeProfileId);
    Object.assign(activeStoredProfile, initialProfile, { crop: { ...crop } });

    const root = document.createElement("div");
    const canvas = document.createElement("canvas");
    const controls = document.createElement("div");
    const quickActions = document.createElement("div");
    const menuToggle = document.createElement("button");
    const menuToggleLabel = document.createElement("span");
    const controlPanel = document.createElement("div");
    const panelHeader = document.createElement("div");
    const profileRow = document.createElement("div");
    const streamRow = document.createElement("div");
    const status = document.createElement("h2");
    const layoutResultStatus = document.createElement("span");
    const feedbackToast = document.createElement("div");
    const feedbackMessage = document.createElement("span");
    const feedbackAction = document.createElement("button");
    const profileSwitcher = document.createElement("div");
    const streamLabel = document.createElement("span");
    const playPauseStream = document.createElement("button");
    const muteStream = document.createElement("button");
    const volumeLabel = document.createElement("label");
    const volumeLabelText = document.createElement("span");
    const volumeInput = document.createElement("input");
    const volumeValue = document.createElement("output");
    const layoutToggle = createButton("Edit frame", "crop", { kind: "tertiary", iconOnly: true });
    const displaySection = document.createElement("fieldset");
    const displayLegend = document.createElement("legend");
    const expandWindowLabel = document.createElement("label");
    const expandWindowText = document.createElement("span");
    const expandWindowInput = document.createElement("input");
    const expandWindowDescription = document.createElement("span");
    const { group: thumbnailsGroup, rows: thumbnailRows } = createThumbnailRows();
    const [{ button: thumbnailButton, canvas: thumbnailCanvas },
      { button: secondaryThumbnailButton, canvas: secondaryThumbnailCanvas }] = thumbnailRows;
    const close = createButton("Close enlarged view", "close", { kind: "tertiary", iconOnly: true });
    const suspendedNotice = document.createElement("div");
    const suspendedMessage = document.createElement("p");
    const closeSuspendedCrop = createButton("Close", "close");
    root.id = ROOT_ID;
    root.lang = resolvedUILanguage;
    root.tabIndex = -1;
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", t("Reframe"));
    root.dataset.streamCropStreamVisible = "false";
    controls.dataset.streamCropControls = "";
    controls.dataset.streamCropIdle = "false";
    quickActions.dataset.streamCropQuickActions = "";
    controlPanel.id = `${ROOT_ID}_control_panel`;
    controlPanel.dataset.streamCropControlPanel = "";
    controlPanel.setAttribute("role", "region");
    const supportsControlPopover = typeof controlPanel.showPopover === "function";
    if (supportsControlPopover) {
      controlPanel.setAttribute("popover", "manual");
    } else {
      controlPanel.hidden = true;
    }
    menuToggle.type = "button";
    menuToggle.dataset.streamCropMenuToggle = "";
    menuToggle.setAttribute("aria-controls", controlPanel.id);
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggleLabel.dataset.streamCropMenuToggleLabel = "";
    menuToggle.append(createIcon("menu"), menuToggleLabel);
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", t("Enlarged region of the Twitch stream"));
    canvas.tabIndex = -1;
    profileSwitcher.id = `${ROOT_ID}_profile`;
    profileSwitcher.dataset.streamCropProfileSwitcher = "";
    profileSwitcher.setAttribute("role", "radiogroup");
    streamLabel.id = `${ROOT_ID}_stream_controls_label`;
    streamLabel.dataset.streamCropVisuallyHidden = "";
    streamRow.dataset.streamCropStreamControls = "";
    streamRow.setAttribute("role", "group");
    streamRow.setAttribute("aria-labelledby", streamLabel.id);
    volumeInput.id = `${ROOT_ID}_stream_volume`;
    volumeInput.type = "range";
    volumeInput.min = "0";
    volumeInput.max = "1";
    volumeInput.step = "0.05";
    volumeLabel.htmlFor = volumeInput.id;
    volumeValue.setAttribute("for", volumeInput.id);
    expandWindowLabel.dataset.streamCropExpandWindowLabel = "";
    expandWindowInput.type = "checkbox";
    expandWindowInput.id = `${ROOT_ID}_expand_window`;
    expandWindowLabel.htmlFor = expandWindowInput.id;
    expandWindowInput.dataset.streamCropExpandWindow = "";
    expandWindowText.id = `${ROOT_ID}_expand_window_text`;
    expandWindowText.textContent = t("Use the entire window");
    expandWindowInput.setAttribute("aria-labelledby", expandWindowText.id);
    expandWindowLabel.append(expandWindowInput, expandWindowText);
    expandWindowDescription.id = `${ROOT_ID}_expand_window_description`;
    expandWindowDescription.dataset.streamCropDisplayHint = "";
    expandWindowDescription.setAttribute("role", "tooltip");
    expandWindowDescription.textContent = t("The enlarged view fills the page, covering chat.");
    expandWindowInput.setAttribute("aria-describedby", expandWindowDescription.id);
    expandWindowLabel.append(expandWindowDescription);
    displaySection.dataset.streamCropDisplaySettings = "";
    displayLegend.textContent = t("Display");
    feedbackToast.dataset.streamCropVisible = "false";
    feedbackMessage.dataset.streamCropFeedbackMessage = "";
    feedbackMessage.setAttribute("role", "status");
    feedbackMessage.setAttribute("aria-live", "polite");
    feedbackMessage.setAttribute("aria-atomic", "true");
    feedbackAction.type = "button";
    feedbackAction.dataset.streamCropFeedbackAction = "";
    feedbackAction.dataset.streamCropButton = "secondary";
    feedbackAction.hidden = true;
    panelHeader.dataset.streamCropPanelHeader = "";
    profileRow.dataset.streamCropSection = "profile";
    streamRow.dataset.streamCropSection = "stream";
    status.dataset.streamCropStatus = "";
    status.id = `${ROOT_ID}_panel_title`;
    const channel = (savedProfileKey ?? "").replace(core.PROFILE_KEY_PREFIX, "");
    controlPanel.setAttribute("aria-labelledby", status.id);
    layoutResultStatus.dataset.streamCropLayoutResultStatus = "";
    layoutResultStatus.dataset.streamCropVisuallyHidden = "";
    layoutResultStatus.setAttribute("role", "status");
    layoutResultStatus.setAttribute("aria-live", "polite");
    layoutResultStatus.setAttribute("aria-atomic", "true");
    feedbackToast.dataset.streamCropFeedback = "";
    suspendedNotice.dataset.streamCropSuspended = "";
    suspendedNotice.hidden = true;
    suspendedNotice.setAttribute("role", "status");
    suspendedNotice.setAttribute("aria-live", "polite");
    suspendedMessage.textContent = t("Waiting for the Twitch video to reconnect…");
    menuToggleLabel.textContent = t("Menu");
    profileSwitcher.setAttribute("aria-label", t("Profile"));
    streamLabel.textContent = t("Stream");
    playPauseStream.type = "button";
    playPauseStream.dataset.streamCropPlayPause = "";
    playPauseStream.dataset.streamCropButton = "secondary";
    muteStream.type = "button";
    muteStream.dataset.streamCropMute = "";
    muteStream.dataset.streamCropButton = "secondary";
    volumeLabelText.textContent = t("Volume");
    volumeLabelText.dataset.streamCropVisuallyHidden = "";
    volumeLabel.append(volumeLabelText, volumeInput, volumeValue);
    layoutToggle.dataset.streamCropLayoutToggle = "";
    close.dataset.streamCropClose = "";

    panelHeader.append(status, layoutToggle, close);
    profileRow.append(profileSwitcher);
    streamRow.append(streamLabel, playPauseStream, muteStream, volumeLabel);
    displaySection.append(displayLegend, expandWindowLabel, thumbnailsGroup);
    controlPanel.append(
      panelHeader,
      profileRow,
      streamRow,
      displaySection
    );
    quickActions.append(menuToggle);
    controls.append(quickActions, feedbackToast, controlPanel, layoutResultStatus);
    feedbackToast.append(feedbackMessage, feedbackAction);
    suspendedNotice.append(suspendedMessage, closeSuspendedCrop);
    root.append(controls, canvas, thumbnailButton, secondaryThumbnailButton, suspendedNotice);
    document.documentElement.appendChild(root);

    const playerHost = video.parentElement instanceof HTMLElement ? video.parentElement : null;
    const playerHostInlinePosition = playerHost?.style.position ?? "";
    const playerHostInlineIsolation = playerHost?.style.isolation ?? "";
    let playerHostPositionAdjusted = false;
    let playerHostIsolationAdjusted = false;

    const context = canvas.getContext("2d");
    const thumbnailContext = thumbnailCanvas.getContext("2d");
    const secondaryThumbnailContext = secondaryThumbnailCanvas.getContext("2d");
    let thumbnail = structuredClone(activeStoredProfile.thumbnail ?? createDefaultThumbnail());
    let secondaryThumbnail = structuredClone(normalizeProfile(activeStoredProfile).secondaryThumbnail);
    let thumbnailPlacement = modeOptions.thumbnailPlacement ?? {};
    let thumbnailLayoutSize = "";
    let renderedThumbnailLayout = "";
    let lastThumbnailFrame = -Infinity;
    let active = true;
    let { zoom, viewMode, fitMode } = activeStoredProfile;
    let frameCallback;
    let animationFrame;
    let layoutAnimationFrame;
    let controlsRevealFrame;
    let controlsHideTimer;
    let feedbackTimer;
    let layoutResultAnnouncementFrame;
    let feedbackVisible = false;
    let feedbackActionHandler = null;
    let profileSaveTimer;
    let controlsPinned = false;
    let streamVisible = false;
    let menuOpen = false;
    let controlPanelAnchorLeft = null;
    let cropSuspended = false;
    let cropOffChannel = false;
    let profileActionInProgress = false;
    let menuSections = null;
    let adBreakWatcher = null;
    let adBreakPlaying = false;
    // Only undo the switch this mode made itself; a manual toggle always wins.
    let restoreCropAfterAd = false;
    let profileBusyFocusOrigin = null;
    let profileBusyFocusOriginAriaDisabled = null;
    let persistenceEnabled = true;
    let playerLayoutDirty = true;
    let lastPlayerLayoutCheck = 0;
    let renderingVisible = true;
    const pointerCanHover = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const viewNavigation = globalThis.StreamCropViewNavigation.create({
      root, video, t,
      getState: () => ({ streamVisible, menuOpen, feedbackVisible,
        manualStream: streamVisible && !restoreCropAfterAd && !adBreakPlaying,
        unavailable: !active || cropSuspended || cropOffChannel || profileActionInProgress }),
      dismissMenu: () => {
        if (!menuOpen) return false;
        setMenuOpen(false);
        root.focus({ preventScroll: true });
        return true;
      },
      revealStream: onWatchStreamClick,
      returnToCrop: onReturnToCropClick
    });

    function getActiveProfile() {
      return profileStore.profiles.find(({ id }) => id === activeProfileId) ?? profileStore.profiles[0];
    }

    function snapshotCurrentProfile() {
      const activeProfile = getActiveProfile();
      if (!activeProfile) return;
      Object.assign(activeProfile, {
        crop: { ...crop },
        zoom,
        viewMode,
        fitMode,
        thumbnail: structuredClone(thumbnail),
        secondaryThumbnail: structuredClone(secondaryThumbnail)
      });
      profileStore.activeProfileId = activeProfileId;
    }

    function syncDisplayControls() {
      expandWindowInput.checked = viewMode === "fullscreen";
      syncThumbnailControls();
    }

    function getThumbnailLayoutBounds() {
      const bounds = { width: root.clientWidth, height: root.clientHeight,
        topRightInset: Math.max(12, controls.offsetTop + quickActions.offsetHeight + 10) };
      const size = `${bounds.width},${bounds.height},${bounds.topRightInset}`;
      if (thumbnailLayoutSize && thumbnailLayoutSize !== size) thumbnailPlacement = {};
      thumbnailLayoutSize = size;
      return bounds;
    }

    function measureThumbnailLayout(settings = [thumbnail, secondaryThumbnail], options) {
      const bounds = getThumbnailLayoutBounds();
      return getVideoThumbnailLayout(video, settings, bounds, options ?? thumbnailPlacement);
    }

    function nextThumbnailLayout(index, layout) {
      const settings = [thumbnail, secondaryThumbnail];
      const corner = layout[index]?.corner ?? settings[index].corner;
      settings[index] = { ...settings[index], corner: core.getNextThumbnailCorner(corner) };
      return measureThumbnailLayout(settings, { anchor: 1 - index,
        anchorCorner: layout[1 - index]?.corner, skipCorner: corner });
    }

    function syncThumbnailControls(layout = measureThumbnailLayout()) {
      const nextLayouts = thumbnailRows.map((row, index) => nextThumbnailLayout(index, layout));
      for (const [index, row] of thumbnailRows.entries()) {
        const settings = row.key === "thumbnail" ? thumbnail : secondaryThumbnail;
        row.input.checked = settings.enabled;
        row.input.disabled = cropSuspended || shouldDisableProfileControl(row.input);
        for (const action of [row.edit, row.reset, row.position, row.size]) {
          action.disabled = cropSuspended || !settings.enabled || shouldDisableProfileControl(action);
        }
        // Keep Restore focusable after use; its handler ignores the unavailable action.
        row.reset.setAttribute("aria-disabled", String(!settings.crop || profileActionInProgress));
        const corner = layout[index]?.corner ?? core.normalizeThumbnailCorner(settings.corner);
        const size = core.normalizeThumbnailSize(settings.size);
        row.button.dataset.streamCropThumbnailCorner = corner;
        setButtonContent(row.position, t("Move thumbnail {letter} from the {corner} to the {next}.", {
          letter: row.marker,
          corner: t(THUMBNAIL_CORNER_LABELS[corner]),
          next: t(THUMBNAIL_CORNER_LABELS[nextLayouts[index][index]?.corner ?? core.getNextThumbnailCorner(corner)])
        }), THUMBNAIL_CORNER_ICONS[corner], { iconOnly: true });
        setButtonContent(row.size, t("Change the size of thumbnail {letter} from {size} to {next}.", {
          letter: row.marker,
          size: t(size),
          next: t(core.getNextThumbnailSize(size))
        }), "thumbnailSize", { iconOnly: true });
        row.summary.textContent = t(THUMBNAIL_SIZE_SUMMARIES[size], {
          corner: t(THUMBNAIL_CORNER_LABELS[corner])
        });
        row.button.hidden = !settings.enabled || streamVisible || cropSuspended;
      }
    }

    async function updateThumbnail(next, target = "thumbnail", { advance = false } = {}) {
      if (cropSuspended || profileActionInProgress) return;
      const secondary = target === "secondaryThumbnail";
      const index = secondary ? 1 : 0;
      const previous = secondary ? secondaryThumbnail : thumbnail;
      const layout = measureThumbnailLayout();
      const previousPlacement = thumbnailPlacement;
      const settings = [thumbnail, secondaryThumbnail];
      const currentCorner = layout[index]?.corner ?? previous.corner;
      settings[index] = advance ? { ...next, corner: core.getNextThumbnailCorner(currentCorner) } : next;
      thumbnailPlacement = next.enabled
        ? { anchor: 1 - index, anchorCorner: layout[1 - index]?.corner } : {};
      if (next.enabled) {
        const resolved = measureThumbnailLayout(settings,
          { ...thumbnailPlacement, ...(advance ? { skipCorner: currentCorner } : {}) });
        next = { ...next, corner: resolved[index]?.corner ?? settings[index].corner };
      }
      if (secondary) secondaryThumbnail = next;
      else thumbnail = next;
      lastThumbnailFrame = -Infinity;
      setProfileEditorBusy(true);
      syncThumbnailControls();
      renderFrame();
      try {
        const saved = await persistProfileWithFeedback({
          failureMessage: secondary ? "Could not save thumbnail B."
            : "Could not save thumbnail A."
        });
        if (!saved && active) {
          if (secondary) secondaryThumbnail = previous;
          else thumbnail = previous;
          thumbnailPlacement = previousPlacement;
        }
      } finally {
        if (active) {
          setProfileEditorBusy(false);
          syncThumbnailControls();
          lastThumbnailFrame = -Infinity;
          renderFrame();
        }
      }
    }

    function getSerializableProfileStore() {
      snapshotCurrentProfile();
      return {
        version: PROFILE_STORE_VERSION,
        autoStart: profileStore.autoStart === true,
        activeProfileId,
        profiles: profileStore.profiles.map((profile) => ({
          id: profile.id,
          name: profile.name,
          shortcutSlot: profile.shortcutSlot,
          crop: { ...profile.crop },
          zoom: profile.zoom,
          viewMode: profile.viewMode,
          fitMode: profile.fitMode,
          ...(profile.thumbnail ? { thumbnail: structuredClone(profile.thumbnail) } : {}),
          secondaryThumbnail: structuredClone(profile.secondaryThumbnail)
        }))
      };
    }

    async function persistProfile() {
      if (!persistenceEnabled || !savedProfileKey) return true;
      const profileKeyToWrite = savedProfileKey;
      const profileStoreToWrite = getSerializableProfileStore();
      const writeEpoch = getProfileWriteEpoch(profileKeyToWrite);
      return await enqueueProfileWrite(profileKeyToWrite, async () => {
        if (
          !persistenceEnabled
          || writeEpoch !== getProfileWriteEpoch(profileKeyToWrite)
        ) {
          return true;
        }
        try {
          await writeProfileValue(profileKeyToWrite, profileStoreToWrite);
          return true;
        } catch {
          return false;
        }
      });
    }

    async function persistProfileWithFeedback({
      successMessage = "",
      failureMessage = "Could not save the profile changes."
    } = {}) {
      const saved = await persistProfile();
      if (!active) return saved;
      if (!saved) {
        showFeedback(t(failureMessage), "error");
        return false;
      }
      if (successMessage) showFeedback(t(successMessage), "success");
      return true;
    }

    function scheduleProfileSave() {
      clearTimeout(profileSaveTimer);
      profileSaveTimer = setTimeout(() => {
        void persistProfileWithFeedback();
      }, 180);
    }

    function showControls() {
      if (!active) return;
      // Twitch's own ad notice owns this corner while the extension steps aside for it.
      if (restoreCropAfterAd) {
        clearTimeout(controlsHideTimer);
        controls.dataset.streamCropIdle = "true";
        return;
      }
      controls.dataset.streamCropIdle = "false";
      clearTimeout(controlsHideTimer);
      if (!controlsPinned) controlsHideTimer = setTimeout(hideControls, 2400);
    }

    function hideControls() {
      if (controlsPinned || controls.matches(":hover") || controls.contains(document.activeElement)) {
        showControls();
        return;
      }

      controls.dataset.streamCropIdle = "true";
    }

    function pinControls() {
      controlsPinned = true;
      showControls();
    }

    function releaseControls() {
      controlsPinned = menuOpen || feedbackVisible;
      viewNavigation.sync();
      showControls();
    }

    function onControlsFocusOut(event) {
      const nextTarget = event.relatedTarget;
      if (!(nextTarget instanceof Node) || !controls.contains(nextTarget)) releaseControls();
    }

    function restoreFocusAfterFeedback() {
      const target = streamVisible ? root : menuToggle;
      if (
        !active
        || !target.isConnected
        || target.disabled
        || target.hidden
        || target.closest("[hidden], [inert]")
      ) return;
      if (streamVisible) viewNavigation.focusStream(true);
      else target.focus({ preventScroll: true });
    }

    function hideFeedback({ restoreFocus = false } = {}) {
      const shouldRestoreFocus = restoreFocus || document.activeElement === feedbackAction;
      clearTimeout(feedbackTimer);
      feedbackVisible = false;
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
      feedbackVisible = true;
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
      if (duration > 0 && !actionLabel) feedbackTimer = setTimeout(hideFeedback, duration);
    }

    function syncFeedbackPlacement() {
      if (menuOpen) {
        panelHeader.after(feedbackToast);
        return;
      }
      controls.insertBefore(feedbackToast, controlPanel);
    }

    async function syncActionShortcut() {
      const shortcut = await getActionShortcut();
      if (!active) return "";
      const ariaShortcut = normalizeAriaKeyShortcut(shortcut);
      if (ariaShortcut) {
        menuToggle.setAttribute("aria-keyshortcuts", ariaShortcut);
      } else {
        menuToggle.removeAttribute("aria-keyshortcuts");
      }
      return shortcut;
    }

    function updateMenuToggle() {
      if (streamVisible) {
        menuToggle.hidden = true;
        return;
      }
      menuToggle.hidden = false;
      menuToggle.setAttribute("aria-expanded", String(menuOpen));
      menuToggle.setAttribute("aria-label", t(menuOpen ? "Close {name} menu" : "Open {name} menu", {
        name: t("Reframe")
      }));
      menuToggle.title = menuToggle.getAttribute("aria-label");
      menuToggleLabel.textContent = t("Menu");
    }

    function applyMenuDisclosureState(open, { restoreFocus = false } = {}) {
      if (open && !menuOpen) menuSections?.show("");
      if (!open) menuSections?.dismiss();
      controlPanel.inert = !open;
      menuOpen = Boolean(open);
      viewNavigation.sync();
      updateMenuToggle();
      syncFeedbackPlacement();

      if (menuOpen) {
        pinControls();
      } else {
        releaseControls();
        if (restoreFocus) menuToggle.focus({ preventScroll: true });
        syncAdBreakView();
      }
    }

    function setStreamVisible(visible, { automatic = false } = {}) {
      const shouldShowStream = Boolean(visible);
      if (!automatic) restoreCropAfterAd = false;
      if (shouldShowStream === streamVisible) return;
      if (shouldShowStream) setMenuOpen(false);
      streamVisible = shouldShowStream;
      syncThumbnailControls();
      lastThumbnailFrame = -Infinity;
      root.dataset.streamCropStreamVisible = String(shouldShowStream);
      canvas.setAttribute("aria-hidden", String(shouldShowStream));
      updateMenuToggle();
      viewNavigation.sync();
      playerLayoutDirty = true;
      applyLayout();
      releaseControls();
    }

    function syncAdBreakView() {
      if (!active || cropSuspended) return;
      if (adBreakPlaying) {
        // An open menu is the user's context; wait for it to close before switching.
        if (streamVisible || restoreCropAfterAd || menuOpen) return;
        restoreCropAfterAd = true;
        setStreamVisible(true, { automatic: true });
        showFeedback(t("Ad break: showing the full stream"));
        return;
      }
      if (!restoreCropAfterAd) return;
      restoreCropAfterAd = false;
      setStreamVisible(false, { automatic: true });
    }

    function positionControlPanel({ reanchor = false } = {}) {
      if (!supportsControlPopover || !menuOpen || !controlPanel.matches(":popover-open")) return;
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
      // Match the trigger width only above 21em to avoid wrapping controls into extra rows.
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
      if (isOpen !== menuOpen) applyMenuDisclosureState(isOpen);
      if (isOpen && (!controlPanel.style.left || !controlPanel.style.top)) {
        positionControlPanel();
      }
    }

    function onRootPointerDown(event) {
      if (!controls.contains(event.target)) {
        if (menuOpen) {
          setMenuOpen(false);
        } else {
          releaseControls();
        }
      }
    }

    function isPointInsideRoot(x, y) {
      const box = root.getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    }

    function onDocumentPointerMove(event) {
      if (!pointerCanHover || controlsPinned || !isPointInsideRoot(event.clientX, event.clientY)) return;
      if (controlsRevealFrame !== undefined) return;
      controlsRevealFrame = requestAnimationFrame(() => {
        controlsRevealFrame = undefined;
        if (active) showControls();
      });
    }

    function onDocumentPointerDown(event) {
      if (isPointInsideRoot(event.clientX, event.clientY)) showControls();
      // The image action consumes this gesture when it dismisses the menu.
      if (viewNavigation.button.contains(event.target)) return;
      if (menuOpen && !controls.contains(event.target)) setMenuOpen(false);
    }

    function getProfileById(profileId) {
      return profileStore.profiles.find(({ id }) => id === profileId) ?? null;
    }

    function isProfileNameTaken(name, ignoredProfileId = null) {
      const normalizedName = name.toLocaleLowerCase("en");
      return profileStore.profiles.some((profile) => (
        profile.id !== ignoredProfileId && profile.name.toLocaleLowerCase("en") === normalizedName
      ));
    }

    function renderProfileOptions() {
      const options = document.createDocumentFragment();
      for (const profile of profileStore.profiles) {
        const option = document.createElement("label");
        option.dataset.streamCropProfileOption = "";
        // A name longer than the chip is clipped, so the full one stays reachable on hover.
        option.title = profile.name;
        const choice = document.createElement("input");
        choice.type = "radio";
        choice.name = `${ROOT_ID}_profile_choice`;
        choice.value = profile.id;
        choice.checked = profile.id === activeProfileId;
        const name = document.createElement("span");
        name.textContent = profile.name;
        option.append(choice, name);
        options.appendChild(option);
      }
      profileSwitcher.replaceChildren(options);
    }

    function getProfileChoices() {
      return [...profileSwitcher.querySelectorAll("input[type=\"radio\"]")];
    }

    function markActiveProfileChoice() {
      for (const choice of getProfileChoices()) choice.checked = choice.value === activeProfileId;
    }

    function syncProfileChoicesDisabled() {
      for (const choice of getProfileChoices()) {
        choice.disabled = shouldDisableProfileControl(choice);
      }
    }

    function shouldDisableProfileControl(control) {
      return profileActionInProgress && control !== profileBusyFocusOrigin;
    }

    function syncProfileControls() {
      renderProfileOptions();
      syncProfileChoicesDisabled();
      layoutToggle.disabled = shouldDisableProfileControl(layoutToggle);
      expandWindowInput.disabled = cropSuspended || profileActionInProgress;
      close.disabled = shouldDisableProfileControl(close);
      announceProfileState();
    }

    function setProfileEditorBusy(busy, { syncControls = true } = {}) {
      const wasBusy = profileActionInProgress;
      if (busy && !wasBusy) {
        const focusCandidate = document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
        const safeBusyOrigins = [
          ...getProfileChoices(),
          ...thumbnailRows.flatMap(({ input, edit, reset, position, size }) => (
            [input, edit, reset, position, size]
          ))
        ];
        profileBusyFocusOrigin = focusCandidate
          && safeBusyOrigins.includes(focusCandidate)
          && root.contains(focusCandidate)
          && !focusCandidate.hidden
          && !focusCandidate.closest("[hidden], [inert]")
          ? focusCandidate
          : null;
        if (profileBusyFocusOrigin && document.activeElement !== profileBusyFocusOrigin) {
          profileBusyFocusOrigin.focus({ preventScroll: true });
        }
        profileBusyFocusOriginAriaDisabled = profileBusyFocusOrigin
          ?.getAttribute("aria-disabled") ?? null;
      }
      if (!busy && wasBusy && profileBusyFocusOrigin) {
        if (profileBusyFocusOriginAriaDisabled === null) {
          profileBusyFocusOrigin.removeAttribute("aria-disabled");
        } else {
          profileBusyFocusOrigin.setAttribute(
            "aria-disabled",
            profileBusyFocusOriginAriaDisabled
          );
        }
      }
      profileActionInProgress = busy;
      viewNavigation.sync();
      syncThumbnailControls();
      controlPanel.setAttribute("aria-busy", String(busy));
      if (syncControls) syncProfileControls();
      if (busy && profileBusyFocusOrigin) {
        profileBusyFocusOrigin.setAttribute("aria-disabled", "true");
      }
      if (!busy && wasBusy) {
        const focusOrigin = profileBusyFocusOrigin;
        profileBusyFocusOrigin = null;
        profileBusyFocusOriginAriaDisabled = null;
        requestAnimationFrame(() => {
          if (!active || !focusOrigin || document.activeElement !== document.body) return;
          const originAvailable = focusOrigin?.isConnected
            && !focusOrigin.hidden
            && !focusOrigin.closest("[hidden], [inert]")
            && !("disabled" in focusOrigin && focusOrigin.disabled);
          if (originAvailable) focusOrigin.focus({ preventScroll: true });
        });
      }
    }

    function applyProfileState(profile) {
      activeProfileId = profile.id;
      profileStore.activeProfileId = profile.id;
      Object.assign(crop, profile.crop);
      zoom = profile.zoom;
      viewMode = profile.viewMode;
      fitMode = profile.fitMode;
      thumbnail = structuredClone(profile.thumbnail ?? createDefaultThumbnail());
      secondaryThumbnail = structuredClone(normalizeProfile(profile).secondaryThumbnail);
      thumbnailPlacement = {};
      lastThumbnailFrame = -Infinity;
      syncDisplayControls();
      playerLayoutDirty = true;
      renderProfileOptions();
      refreshViewControls();
    }

    async function switchProfile(profileId, { successMessage = "Profile selected" } = {}) {
      const nextProfile = getProfileById(profileId);
      if (!nextProfile || nextProfile.id === activeProfileId) {
        markActiveProfileChoice();
        return false;
      }

      clearTimeout(profileSaveTimer);
      snapshotCurrentProfile();
      const previousProfile = getActiveProfile();
      applyProfileState(nextProfile);
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback({ successMessage });
        if (!saved && active) applyProfileState(previousProfile);
        return saved;
      } finally {
        if (active) setProfileEditorBusy(false);
      }
    }

    async function applyProfileShortcut(
      shortcutSlot,
      { persistActiveSelection = false } = {}
    ) {
      if (!active) return false;
      if (profileActionInProgress || cropSuspended) {
        showPageToast(t("Finish the current task before switching profiles."));
        return false;
      }

      const nextProfile = profileStore.profiles.find(
        (profile) => profile.shortcutSlot === shortcutSlot
      );
      if (!nextProfile) {
        showPageToast(t(
          "No profile on this channel uses shortcut {number}.",
          { number: shortcutSlot }
        ));
        return false;
      }

      if (nextProfile.id !== activeProfileId) {
        const saved = await switchProfile(nextProfile.id, { successMessage: "" });
        if (!saved || !active) return false;
      } else if (persistActiveSelection) {
        const saved = await persistProfileWithFeedback();
        if (!saved || !active) return false;
      }
      if (streamVisible) setStreamVisible(false);
      showPageToast(t("Profile {name} selected", { name: nextProfile.name }), {
        duration: 1800
      });
      if (!menuOpen) {
        releaseControls();
        hideControls();
      }
      return true;
    }

    // The active video mode serializes every profile write.
    function getProfileState() {
      return {
        channel,
        limit: MAX_PROFILES_PER_CHANNEL,
        activeProfileId,
        autoStart: profileStore.autoStart === true,
        busy: profileActionInProgress || cropSuspended,
        profiles: profileStore.profiles.map(({ id, name, shortcutSlot }) => ({
          id, name, shortcutSlot
        }))
      };
    }

    function announceProfileState() {
      if (active) publishProfileState(getProfileState());
    }

    function validateProfileName(requestedName, ignoredProfileId = null) {
      const name = normalizeProfileName(requestedName, "");
      if (!name) return { name: null, reason: "empty-name" };
      if (isProfileNameTaken(name, ignoredProfileId)) return { name: null, reason: "duplicate-name" };
      return { name, reason: "" };
    }

    function createManagedProfile(requestedName) {
      if (profileActionInProgress || cropSuspended) return { ok: false, reason: "busy" };
      const { name, reason } = validateProfileName(requestedName);
      if (!name) return { ok: false, reason };

      snapshotCurrentProfile();
      const previousProfileStore = getSerializableProfileStore();
      const selectionProfileStore = getSerializableProfileStore();
      const sourceProfile = selectionProfileStore.profiles.find(
        ({ id }) => id === selectionProfileStore.activeProfileId
      ) ?? selectionProfileStore.profiles[0];
      const shortcutSlot = getAvailableProfileShortcutSlot(selectionProfileStore.profiles);
      if (shortcutSlot === null) return { ok: false, reason: "limit" };

      const newProfile = {
        ...sourceProfile,
        id: createProfileId(),
        name,
        shortcutSlot,
        crop: { ...sourceProfile.crop },
        zoom: 1
      };
      selectionProfileStore.profiles.push(newProfile);
      selectionProfileStore.activeProfileId = newProfile.id;

      // Keep the previous store so Cancel leaves the new profile uncreated.
      clearCurrentMode();
      startSelection(findMainVideo() || video, {
        profileStore: selectionProfileStore,
        cancelProfileStore: previousProfileStore,
        profileKey: savedProfileKey,
        restoreOnCancel: true,
        returnMenuView: "profiles"
      });
      return { ok: true, selecting: true };
    }

    async function renameManagedProfile(profileId, requestedName) {
      if (profileActionInProgress || cropSuspended) return { ok: false, reason: "busy" };
      const profile = getProfileById(profileId);
      if (!profile) return { ok: false, reason: "missing-profile" };
      const { name, reason } = validateProfileName(requestedName, profile.id);
      if (!name) return { ok: false, reason };
      if (name === profile.name) return { ok: true, state: getProfileState() };

      const previousName = profile.name;
      profile.name = name;
      renderProfileOptions();
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback();
        if (!saved && active) {
          profile.name = previousName;
          renderProfileOptions();
        }
        if (saved && active) showFeedback(t("Profile renamed"), "success");
        return saved ? { ok: true, state: getProfileState() } : { ok: false, reason: "storage" };
      } finally {
        if (active) setProfileEditorBusy(false);
      }
    }

    async function deleteManagedProfile(profileId) {
      if (profileActionInProgress || cropSuspended) return { ok: false, reason: "busy" };
      if (profileStore.profiles.length <= 1) return { ok: false, reason: "last-profile" };
      const deletedIndex = profileStore.profiles.findIndex(({ id }) => id === profileId);
      if (deletedIndex === -1) return { ok: false, reason: "missing-profile" };

      snapshotCurrentProfile();
      const [deletedProfile] = profileStore.profiles.splice(deletedIndex, 1);
      const wasActive = deletedProfile.id === activeProfileId;
      if (wasActive) {
        applyProfileState(
          profileStore.profiles[Math.min(deletedIndex, profileStore.profiles.length - 1)]
        );
      }
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback();
        if (!saved && active) {
          profileStore.profiles.splice(deletedIndex, 0, deletedProfile);
          if (wasActive) applyProfileState(deletedProfile);
          return { ok: false, reason: "storage" };
        }
        if (saved && active) {
          showFeedback(t("Profile deleted"), "success", {
            actionLabel: "Undo",
            onAction: () => { void restoreDeletedProfile(deletedProfile, deletedIndex); }
          });
        }
        return saved ? { ok: true, state: getProfileState() } : { ok: false, reason: "storage" };
      } finally {
        if (active) setProfileEditorBusy(false);
      }
    }

    async function restoreDeletedProfile(deletedProfile, deletedIndex) {
      if (!active || profileActionInProgress || getProfileById(deletedProfile.id)) return;
      if (profileStore.profiles.length >= MAX_PROFILES_PER_CHANNEL) {
        showFeedback(t("Could not restore the profile."), "error");
        return;
      }
      const profileBeforeRestore = getActiveProfile();
      profileStore.profiles.splice(
        Math.min(deletedIndex, profileStore.profiles.length),
        0,
        deletedProfile
      );
      applyProfileState(deletedProfile);
      setProfileEditorBusy(true);
      try {
        const restored = await persistProfileWithFeedback({
          failureMessage: "Could not restore the profile."
        });
        if (!restored && active) {
          profileStore.profiles = profileStore.profiles.filter(
            ({ id }) => id !== deletedProfile.id
          );
          if (profileBeforeRestore) applyProfileState(profileBeforeRestore);
        } else if (restored && active) {
          showFeedback(t("Profile restored"), "success");
        }
      } finally {
        if (active) setProfileEditorBusy(false);
      }
    }

    async function selectManagedProfile(profileId) {
      if (profileActionInProgress || cropSuspended) return { ok: false, reason: "busy" };
      if (profileId === activeProfileId) return { ok: true, state: getProfileState() };
      if (!getProfileById(profileId)) return { ok: false, reason: "missing-profile" };
      const saved = await switchProfile(profileId);
      if (saved && active && streamVisible) setStreamVisible(false);
      return saved ? { ok: true, state: getProfileState() } : { ok: false, reason: "storage" };
    }

    async function setManagedAutoStart(enabled) {
      if (profileActionInProgress || cropSuspended) return { ok: false, reason: "busy" };
      const previous = profileStore.autoStart === true;
      if (previous === enabled) return { ok: true, state: getProfileState() };
      profileStore.autoStart = enabled;
      setProfileEditorBusy(true, { syncControls: false });
      try {
        const saved = await persistProfileWithFeedback({
          failureMessage: "Could not save the automatic start setting."
        });
        if (!saved && active) profileStore.autoStart = previous;
        return saved ? { ok: true, state: getProfileState() } : { ok: false, reason: "storage" };
      } finally {
        if (active) setProfileEditorBusy(false, { syncControls: false });
        announceProfileState();
      }
    }

    function handleProfileManagementMessage(message) {
      if (isRuntimeMessage(message, "get-profile-state")) {
        return { ok: true, state: getProfileState() };
      }
      if (isRuntimeMessage(message, "select-profile")) {
        return selectManagedProfile(message.profileId);
      }
      if (isRuntimeMessage(message, "create-profile")) {
        return createManagedProfile(message.name);
      }
      if (isRuntimeMessage(message, "rename-profile")) {
        return renameManagedProfile(message.profileId, message.name);
      }
      if (isRuntimeMessage(message, "delete-profile")) {
        return deleteManagedProfile(message.profileId);
      }
      if (isRuntimeMessage(message, "set-auto-start")) {
        return setManagedAutoStart(message.enabled === true);
      }
      return null;
    }

    async function reconnectCrop(nextVideo, nextProfileKey, { profileChanged }) {
      const viewingState = { streamVisible, restoreCropAfterAd, menuOpen, menuView: menuSections?.view,
        thumbnailPlacement };
      const currentProfileStore = getSerializableProfileStore();
      const currentProfile = currentProfileStore.profiles.find(
        ({ id }) => id === currentProfileStore.activeProfileId
      );

      if (!profileChanged && currentProfile) {
        clearCurrentMode();
        startCrop(
          nextVideo,
          currentProfile.crop,
          currentProfile,
          savedProfileKey,
          currentProfileStore,
          { ...viewingState, persistOnStart: false }
        );
        return;
      }

      await persistProfile();
      if (!active) return;
      clearCurrentMode();
      await startSavedMode(nextProfileKey, { openWhenMissing: false, requireAutoStart: true });
    }

    function setCropSuspended(suspended) {
      cropSuspended = Boolean(suspended);
      viewNavigation.sync();
      syncThumbnailControls();
      root.dataset.streamCropSuspendedState = String(cropSuspended);
      controls.inert = cropSuspended;
      canvas.inert = cropSuspended;
      suspendedNotice.hidden = !cropSuspended;
      if (!cropSuspended) {
        // A reconnected video may have outlived the ad it was suspended during.
        syncAdBreakView();
        return;
      }
      if (root.isConnected) closeSuspendedCrop.focus({ preventScroll: true });
    }

    // Off the channel page Twitch moves the same video into its mini player. The overlay hides and
    // lets the player go instead of veiling it as a dropped stream; returning restores the crop.
    function setCropOffChannel(offChannel) {
      const next = Boolean(offChannel);
      if (next === cropOffChannel) return;
      cropOffChannel = next;
      viewNavigation.sync();
      if (next) {
        // A popover lives in the top layer, so hiding the root alone would leave the menu visible.
        setMenuOpen(false);
        hideControls();
        root.hidden = true;
        cancelScheduledFrame();
        attachRootToViewport();
        return;
      }
      root.hidden = false;
      playerLayoutDirty = true;
      applyLayout();
      renderFrame();
      scheduleFrame();
    }

    function restorePlayerHostStyles() {
      if (!playerHost) return;
      if (playerHostPositionAdjusted) {
        if (playerHost.style.position === "relative") {
          playerHost.style.position = playerHostInlinePosition;
        }
        playerHostPositionAdjusted = false;
      }
      if (playerHostIsolationAdjusted) {
        if (playerHost.style.isolation === "isolate") {
          playerHost.style.isolation = playerHostInlineIsolation;
        }
        playerHostIsolationAdjusted = false;
      }
    }

    function attachRootToPlayer() {
      if (!playerHost?.isConnected) return false;

      const hostStyle = getComputedStyle(playerHost);
      if (hostStyle.position === "static") {
        playerHost.style.position = "relative";
        playerHostPositionAdjusted = true;
      }
      if (hostStyle.isolation !== "isolate") {
        playerHost.style.isolation = "isolate";
        playerHostIsolationAdjusted = true;
      }
      if (root.parentElement !== playerHost) playerHost.appendChild(root);
      root.style.position = "absolute";
      return true;
    }

    function attachRootToViewport() {
      if (root.parentElement !== document.documentElement) document.documentElement.appendChild(root);
      restorePlayerHostStyles();
      root.style.position = "fixed";
    }

    function getRootViewMode() {
      return streamVisible ? "player" : viewMode;
    }

    function applyLayout() {
      const rootViewMode = getRootViewMode();
      const attachedToPlayer = rootViewMode === "player" && attachRootToPlayer();
      if (!attachedToPlayer) attachRootToViewport();

      root.style.inset = "auto";
      root.style.left = "auto";
      root.style.top = "auto";
      root.style.right = "auto";
      root.style.bottom = "auto";
      root.style.resize = "none";
      root.style.border = "0";
      root.style.borderRadius = "0";
      root.style.boxShadow = "none";
      root.style.minWidth = "0";
      root.style.minHeight = "0";
      root.style.maxWidth = "none";
      root.style.maxHeight = "none";

      if (rootViewMode === "fullscreen") {
        Object.assign(root.style, {
          left: "0",
          top: "0",
          width: "100vw",
          height: "100vh"
        });
        return;
      }

      if (rootViewMode === "player") {
        const box = video.getBoundingClientRect();
        const hostBox = playerHost?.getBoundingClientRect();
        Object.assign(root.style, {
          left: `${hostBox ? box.left - hostBox.left + (playerHost?.scrollLeft ?? 0) : box.left}px`,
          top: `${hostBox ? box.top - hostBox.top + (playerHost?.scrollTop ?? 0) : box.top}px`,
          width: `${box.width}px`,
          height: `${box.height}px`,
          borderRadius: getComputedStyle(video).borderRadius || "0"
        });
        playerLayoutDirty = false;
        lastPlayerLayoutCheck = performance.now();
        return;
      }
    }

    function updateStatus() {
      if (menuSections) return;
      status.dataset.streamCropStatusKind = "controls";
      status.textContent = t("Controls");
    }

    function announceLayoutResult(message) {
      if (layoutResultAnnouncementFrame !== undefined) {
        cancelAnimationFrame(layoutResultAnnouncementFrame);
      }
      layoutResultStatus.textContent = "";
      layoutResultAnnouncementFrame = requestAnimationFrame(() => {
        layoutResultAnnouncementFrame = undefined;
        if (active) layoutResultStatus.textContent = t(message);
      });
    }

    function syncControlSectionsVisibility() {
      const singleProfile = profileStore.profiles.length <= 1;
      profileSwitcher.hidden = singleProfile;
    }

    function refreshViewControls() {
      syncProfileChoicesDisabled();
      expandWindowInput.disabled = cropSuspended || profileActionInProgress;
      syncDisplayControls();
      syncControlSectionsVisibility();
      applyLayout();
      if (menuOpen) setMenuOpen(true);
      updateStatus();
      renderFrame();
      showControls();
      positionControlPanel({ reanchor: true });
    }

    function startLayoutEdit(target = "frame") {
      if (cropSuspended || profileActionInProgress) return;
      clearTimeout(profileSaveTimer);
      const store = getSerializableProfileStore();
      const initialCrop = target === "secondaryThumbnail" ? secondaryThumbnail.crop
        : target === "thumbnail" ? thumbnail.crop : { ...crop };
      const thumbnailTopInset = getThumbnailLayoutBounds().topRightInset;
      clearCurrentMode();
      startSelection(findMainVideo() || video, {
        thumbnailTopInset,
        thumbnailPlacement,
        profileStore: store,
        profileKey: savedProfileKey,
        initialCrop,
        target,
        returnMenuView: target === "secondaryThumbnail" ? "display" : "",
        restoreOnCancel: true
      });
    }

    function renderCanvasFrame(targetCanvas, targetContext, cssWidth, cssHeight, pixelRatio = 1) {
      if (!targetContext) return;
      const width = Math.max(1, Math.round(cssWidth * pixelRatio));
      const height = Math.max(1, Math.round(cssHeight * pixelRatio));

      if (targetCanvas.width !== width || targetCanvas.height !== height) {
        targetCanvas.width = width;
        targetCanvas.height = height;
      }

      drawCropFrame(targetCanvas, targetContext, video, crop, zoom, fitMode);
    }

    function renderFrame() {
      if (!active) return;
      if (getRootViewMode() === "player" && playerLayoutDirty) applyLayout();
      canvas.removeAttribute("style");
      renderCanvasFrame(canvas, context, root.clientWidth, root.clientHeight, window.devicePixelRatio || 1);
      renderThumbnail();
    }

    function renderThumbnail() {
      if (document.hidden || !renderingVisible || (thumbnailButton.hidden && secondaryThumbnailButton.hidden)) return;
      const layout = measureThumbnailLayout();
      const signature = JSON.stringify(layout);
      if (signature !== renderedThumbnailLayout) {
        renderedThumbnailLayout = signature;
        // A paused video may never deliver another frame after its layout changes.
        lastThumbnailFrame = -Infinity;
        for (const [index, row] of thumbnailRows.entries()) {
          const box = layout[index];
          if (!box) continue;
          Object.assign(row.button.style, { left: `${box.x}px`, top: `${box.y}px`, right: "auto", bottom: "auto",
            width: `${box.width}px`, height: `${box.height}px` });
        }
        syncThumbnailControls(layout);
      }
      const now = performance.now();
      if (now - lastThumbnailFrame < 1000 / 15) return;
      lastThumbnailFrame = now;
      // Both previews share one throttle and the existing video frame loop.
      for (const [settings, button, canvas, context] of [
        [thumbnail, thumbnailButton, thumbnailCanvas, thumbnailContext],
        [secondaryThumbnail, secondaryThumbnailButton, secondaryThumbnailCanvas, secondaryThumbnailContext]
      ]) {
        if (button.hidden || !context) continue;
        const area = settings.crop ?? { x: 0, y: 0, width: 1, height: 1 };
        const box = layout[settings === thumbnail ? 0 : 1];
        if (!box) continue;
        const { width, height } = box;
        const pixels = Math.min(window.devicePixelRatio || 1, 1.5);
        const bufferWidth = Math.max(1, Math.round(width * pixels));
        const bufferHeight = Math.max(1, Math.round(height * pixels));
        if (canvas.width !== bufferWidth) canvas.width = bufferWidth;
        if (canvas.height !== bufferHeight) canvas.height = bufferHeight;
        drawCropFrame(canvas, context, video, area, 1, "contain");
      }
    }

    function drawFrame(timestamp = performance.now()) {
      frameCallback = undefined;
      animationFrame = undefined;
      if (!active) return;
      if (getRootViewMode() === "player" && timestamp - lastPlayerLayoutCheck >= 1000) {
        playerLayoutDirty = true;
      }
      renderFrame();
      scheduleFrame();
    }

    function requestNextVideoFrame() {
      if (!active) return;
      if (typeof video.requestVideoFrameCallback === "function") {
        frameCallback = video.requestVideoFrameCallback(drawFrame);
      } else {
        animationFrame = requestAnimationFrame(drawFrame);
      }
    }

    function scheduleFrame() {
      if (!active || frameCallback !== undefined || animationFrame !== undefined) return;
      if (document.hidden || !renderingVisible) return;
      requestNextVideoFrame();
    }

    function cancelScheduledFrame() {
      if (frameCallback !== undefined && typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(frameCallback);
      }
      if (animationFrame !== undefined) cancelAnimationFrame(animationFrame);
      frameCallback = undefined;
      animationFrame = undefined;
    }

    function onDocumentVisibilityChange() {
      if (document.hidden) {
        cancelScheduledFrame();
        return;
      }
      renderFrame();
      scheduleFrame();
    }

    function onRootIntersection(entries) {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      renderingVisible = entry.isIntersecting;
      if (!renderingVisible) {
        cancelScheduledFrame();
        return;
      }
      renderFrame();
      scheduleFrame();
    }

    function onKeyDown(event) {
      if (event.key !== "Escape") return;
      if (menuOpen && getComputedStyle(expandWindowDescription).visibility === "visible") {
        expandWindowLabel.dataset.streamCropHintDismissed = "true";
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (menuOpen && menuSections?.escape()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (streamVisible) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setStreamVisible(false);
        viewNavigation.button.focus({ preventScroll: true });
        return;
      }
      if (menuOpen) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setMenuOpen(false, { restoreFocus: true });
        return;
      }
      if (viewNavigation.dismissHint()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }

    function onWindowResize() {
      if (getRootViewMode() === "player") {
        schedulePlayerLayoutUpdate();
        return;
      }
      if (menuOpen) requestControlPanelReposition({ reanchor: true });
      if (getRootViewMode() === "fullscreen") {
        renderFrame();
      }
    }

    function schedulePlayerLayoutUpdate() {
      playerLayoutDirty = true;
      if (!active || getRootViewMode() !== "player" || layoutAnimationFrame !== undefined) return;
      layoutAnimationFrame = requestAnimationFrame(() => {
        layoutAnimationFrame = undefined;
        renderFrame();
        // The panel's bounds depend on the freshly resized player.
        if (menuOpen) requestControlPanelReposition({ reanchor: true });
      });
    }

    function onWindowScroll() {
      schedulePlayerLayoutUpdate();
      if (menuOpen) requestControlPanelReposition({ reanchor: true });
    }

    function onWatchStreamClick(event) {
      if (streamVisible || cropSuspended || cropOffChannel || profileActionInProgress) return;
      setStreamVisible(true);
      viewNavigation.focusStream(event.detail === 0);
    }

    function onReturnToCropClick(event) {
      if (!streamVisible) return;
      event.stopPropagation();
      setStreamVisible(false);
      (event.detail === 0 ? viewNavigation.button : root).focus({ preventScroll: true });
    }

    function onMenuToggleClick(event) {
      const shouldOpen = !menuOpen;
      setMenuOpen(shouldOpen);
      if (!shouldOpen && event.detail > 0 && document.activeElement === menuToggle) {
        menuToggle.blur();
      }
    }

    function onProfileSwitcherChange(event) {
      const choice = event.target;
      if (!(choice instanceof HTMLInputElement) || choice.type !== "radio") return;
      if (profileActionInProgress) {
        markActiveProfileChoice();
        return;
      }
      void switchProfile(choice.value);
      releaseControls();
    }

    function onExpandWindowClick(event) {
      if (cropSuspended || profileActionInProgress) return;
      viewMode = expandWindowInput.checked ? "fullscreen" : "player";
      playerLayoutDirty = true;
      syncDisplayControls();
      applyLayout();
      renderFrame();
      scheduleProfileSave();
      setMenuOpen(false, { restoreFocus: event.detail === 0 });
      if (event.detail > 0) root.focus({ preventScroll: true });
    }

    function onExtensionStorageChanged(changes, areaName) {
      if (areaName !== "local" || !savedProfileKey) return;
      const currentProfileChange = changes[savedProfileKey];
      if (!currentProfileChange) return;
      const fingerprint = getProfileChangeFingerprint(currentProfileChange.newValue);
      if (consumeOwnProfileWrite(savedProfileKey, fingerprint)) return;
      if (currentProfileChange.newValue === undefined && !persistenceEnabled) return;
      clearTimeout(profileSaveTimer);
      persistenceEnabled = false;
      void beginProfileConflictRecovery(savedProfileKey, currentProfileChange.newValue);
      autoStartSuppressedKey = savedProfileKey;
      if (active) {
        showPageToast(t(currentProfileChange.newValue === undefined
          ? "Extension data deleted"
          : "Reopen Reframe to load the profiles changed in another tab."), {
          duration: 4800
        });
        clearCurrentMode();
      }
    }

    const playerResizeObserver = typeof ResizeObserver === "function"
      ? new ResizeObserver(schedulePlayerLayoutUpdate)
      : null;
    const renderVisibilityObserver = typeof IntersectionObserver === "function"
      ? new IntersectionObserver(onRootIntersection, { rootMargin: "200px" })
      : null;

    events.listen(menuToggle, "click", onMenuToggleClick);
    events.listen(controlPanel, "toggle", onControlPanelToggle);
    events.listen(profileSwitcher, "change", onProfileSwitcherChange);
    const streamControls = globalThis.StreamCropPlaybackControls.create({
      video, playPauseStream, muteStream, volumeInput, volumeValue,
      t, setButtonContent, showFeedback
    });
    events.listen(feedbackAction, "click", onFeedbackActionClick);
    events.listen(closeSuspendedCrop, "click", dismissCurrentMode);
    events.listen(expandWindowInput, "click", onExpandWindowClick);
    events.listen(expandWindowDescription, "click", (event) => event.preventDefault());
    for (const eventName of ["pointerenter", "focusin"]) {
      events.listen(expandWindowLabel, eventName, () => {
        delete expandWindowLabel.dataset.streamCropHintDismissed;
      });
    }
    events.listen(layoutToggle, "click", () => startLayoutEdit());
    for (const row of thumbnailRows) {
      const settings = () => row.key === "thumbnail" ? thumbnail : secondaryThumbnail;
      events.listen(row.input, "change", () => {
        if (cropSuspended || profileActionInProgress) {
          row.input.checked = settings().enabled;
          return;
        }
        const current = settings();
        void updateThumbnail({ ...current, enabled: row.input.checked }, row.key);
      });
      events.listen(row.edit, "click", () => startLayoutEdit(row.key));
      events.listen(row.reset, "click", () => {
        if (!settings().crop || row.reset.getAttribute("aria-disabled") === "true") return;
        void updateThumbnail({ ...settings(), crop: null }, row.key);
      });
      events.listen(row.position, "click", () => {
        void updateThumbnail(settings(), row.key, { advance: true });
      });
      events.listen(row.size, "click", () => {
        void updateThumbnail({ ...settings(), size: core.getNextThumbnailSize(settings().size) }, row.key);
      });
    }
    for (const { button } of thumbnailRows) {
      events.listen(button, "click", onWatchStreamClick);
    }
    events.listen(close, "click", dismissCurrentMode);
    events.listen(root, "pointerdown", onRootPointerDown);
    events.listen(controls, "pointerdown", pinControls);
    events.listen(controls, "pointerenter", showControls);
    events.listen(controls, "pointerleave", showControls);
    events.listen(controls, "focusin", pinControls);
    events.listen(controls, "focusout", onControlsFocusOut);
    events.listen(window, "keydown", onKeyDown, true);
    events.listen(window, "resize", onWindowResize);
    events.listen(window, "scroll", onWindowScroll, true);
    events.listen(document, "pointerdown", onDocumentPointerDown, true);
    events.listen(document, "pointermove", onDocumentPointerMove, true);
    events.listen(document, "visibilitychange", onDocumentVisibilityChange);
    chrome.storage.onChanged.addListener(onExtensionStorageChanged);
    playerResizeObserver?.observe(video);
    renderVisibilityObserver?.observe(root);
    const stopAutoReconnect = createAutoReconnectMonitor({
      video,
      profileKey: savedProfileKey,
      onReconnect: reconnectCrop,
      setSuspended: setCropSuspended,
      setOffChannel: setCropOffChannel
    });
    activateProfileShortcut = applyProfileShortcut;
    manageProfilesFromPanel = handleProfileManagementMessage;
    // Reopening from the icon always starts at the menu home.
    revealCurrentMode = ({ expandMenu = true } = {}) => {
      if (streamVisible) setStreamVisible(false);
      menuSections?.show("");
      void syncActionShortcut();
      // Nothing is drawn over the video until the pointer returns to it.
      if (!expandMenu) {
        setMenuOpen(false);
        hideControls();
        return;
      }
      setMenuOpen(true);
      showControls();
      requestAnimationFrame(() => {
        if (!active) return;
        if (cropSuspended) {
          closeSuspendedCrop.focus({ preventScroll: true });
        } else {
          layoutToggle.focus({ preventScroll: true });
        }
      });
    };

    teardown = () => {
      stopAutoReconnect();
      active = false;
      viewNavigation.destroy();
      menuSections?.destroy();
      cancelScheduledFrame();
      if (layoutAnimationFrame !== undefined) cancelAnimationFrame(layoutAnimationFrame);
      if (controlsRevealFrame !== undefined) cancelAnimationFrame(controlsRevealFrame);
      clearTimeout(controlsHideTimer);
      clearTimeout(feedbackTimer);
      if (layoutResultAnnouncementFrame !== undefined) {
        cancelAnimationFrame(layoutResultAnnouncementFrame);
      }
      clearTimeout(profileSaveTimer);
      adBreakWatcher?.destroy();
      adBreakWatcher = null;
      if (!profileActionInProgress) void persistProfile();
      playerResizeObserver?.disconnect();
      renderVisibilityObserver?.disconnect();
      restorePlayerHostStyles();
      profileSwitcher.replaceChildren();
      events.clear();
      streamControls.destroy();
      chrome.storage.onChanged.removeListener(onExtensionStorageChanged);
      root.remove();
    };

    menuSections = globalThis.StreamCropControlMenu.create({
      panel: controlPanel, header: panelHeader, title: status,
      homeElements: [streamRow, layoutToggle, close], profileRow, displaySection,
      getProfileState, request: handleProfileManagementMessage, createButton, createIcon, t,
      onUpdate: () => { if (menuOpen) requestControlPanelReposition(); }
    });
    updateMenuProfiles = menuSections.update;
    streamControls.sync();
    renderProfileOptions();
    // Moving the root after opening its popover would close the panel.
    applyLayout();
    setMenuOpen(modeOptions.menuOpen === true);
    if (modeOptions.menuOpen && modeOptions.menuView) menuSections.show(modeOptions.menuView);
    if (modeOptions.streamVisible) setStreamVisible(true);
    restoreCropAfterAd = modeOptions.restoreCropAfterAd === true;
    viewNavigation.sync();
    refreshViewControls();
    announceProfileState();
    if (modeOptions?.persistOnStart !== false) void persistProfileWithFeedback();
    if (modeOptions?.message) announceLayoutResult(modeOptions.message);
    showControls();
    void syncActionShortcut();
    drawFrame();
    // Keep keyboard navigation near the video without opening or pinning controls.
    if (modeOptions.focusAfterEdit) {
      if (modeOptions.menuView) menuSections.show(modeOptions.menuView, { focus: true });
      else root.focus({ preventScroll: true });
    }
    adBreakWatcher = globalThis.StreamCropAdBreak.create({
      onChange(playing) {
        if (!active) return;
        adBreakPlaying = playing;
        syncAdBreakView();
        viewNavigation.sync();
      }
    });
  }

  createAutoStartMonitor();
})();
