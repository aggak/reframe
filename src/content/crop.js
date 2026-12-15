(() => {
  if (globalThis.StreamCropCrop || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const { normalizeCrop, normalizeProfile, createDefaultThumbnail } = core;
  const {
    t, getChannelProfileKey, getProfileKeyChannel, createProfileStore, normalizeProfileStore,
    restartSavedMode, setCurrentMode, clearCurrentMode, dismissCurrentMode,
    setAutoStartSuppressedKey, publishMenuState, closeMenu, isMenuOpen
  } = globalThis.StreamCropSession;
  const { getOverlayHost } = globalThis.StreamCropUI;
  const { findMainVideo, createAutoReconnectMonitor } = globalThis.StreamCropVideo;
  const startSelection = (...args) => globalThis.StreamCropFrameEditor.start(...args);
  const ESCAPE_CONTEXTS = [
    'input:not([type])', 'input[type="text"]', 'input[type="search"]', 'input[type="email"]',
    'input[type="tel"]', 'input[type="url"]', 'input[type="password"]', 'textarea',
    '[role="menu"]', '[role="listbox"]', '[role="dialog"]', 'dialog[open]'
  ].join(", ");
  const DONE = Object.freeze({ ok: true });
  const BUSY = Object.freeze({ ok: false, reason: "busy" });
  const NOT_READY = Object.freeze({ ok: false, reason: "not-ready" });
  const MENU_ATTACH_TIMEOUT_MS = 1000;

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
    if (!crop) return false;

    const initialProfile = normalizeProfile({ ...savedProfile, crop }) ?? normalizeProfile({ crop });
    const profileStore = normalizeProfileStore(savedProfileStore) ?? createProfileStore(initialProfile);
    const activeStoredProfile = profileStore.profiles
      .find(({ id }) => id === profileStore.activeProfileId);
    Object.assign(activeStoredProfile, initialProfile, { crop: { ...crop } });

    const initialStreamVisible = Boolean(modeOptions.streamVisible);
    const elements = globalThis.StreamCropCropElements.create();
    const {
      root, canvas, controls, layoutResultStatus, feedbackAction, thumbnail,
      suspendedNotice, closeSuspendedCrop
    } = elements;
    root.dataset.streamCropStreamVisible = String(initialStreamVisible);
    canvas.setAttribute("aria-hidden", String(initialStreamVisible));
    getOverlayHost().appendChild(root);

    const channel = getProfileKeyChannel(savedProfileKey);
    const state = {
      thumbnail: structuredClone(activeStoredProfile.thumbnail ?? createDefaultThumbnail()),
      active: true,
      viewMode: activeStoredProfile.viewMode,
      streamVisible: initialStreamVisible,
      awaitingCrop: Boolean(modeOptions.awaitingCrop && initialStreamVisible),
      menuOpen: false,
      cropSuspended: false,
      cropOffChannel: false,
      profileActionInProgress: false,
      restoreCropAfterAd: modeOptions.restoreCropAfterAd === true,
      playerLayoutDirty: true,
      renderingVisible: true
    };
    let hadMenuOpen = false;
    let menuAttachTimer;
    let layoutResultAnnouncementFrame;
    let adBreakWatcher = null;
    let adBreakPlaying = false;
    const viewNavigation = globalThis.StreamCropViewNavigation.create({
      root, thumbnail, t,
      getState: () => ({ streamVisible: state.streamVisible,
        unavailable: !state.active || state.cropSuspended || state.cropOffChannel
          || state.profileActionInProgress }),
      dismissMenu: () => {
        if (!state.menuOpen) return false;
        closeMenu();
        return true;
      },
      revealStream: onWatchStreamClick
    });
    const focusTargets = { watch: viewNavigation.button, thumbnail: thumbnail.button };
    let focusBeforeSuspension;
    const {
      runFeedbackAction, showFeedback, getFeedback, setMenuOpen, destroy: destroyControls
    } = globalThis.StreamCropCropControls.create({
      state, elements, viewNavigation, syncAdBreakView, exitFullWindow,
      onFeedbackHidden: maybeTeardownAwaitingCrop
    });
    const {
      syncThumbnail, getThumbnailMenuState, renderThumbnail
    } = globalThis.StreamCropCropThumbnails.create({ state, elements, video });
    const {
      attachRootToViewport, getRootViewMode, applyLayout, renderFrame, drawFrame, scheduleFrame,
      cancelScheduledFrame, onDocumentVisibilityChange, onRootIntersection,
      schedulePlayerLayoutUpdate, updatePlayerLayoutNow, syncCaptions, destroy: destroyRender
    } = globalThis.StreamCropCropRender.create({ state, elements, video, crop, renderThumbnail });
    const {
      getSerializableProfileStore, persistProfile, scheduleProfileSave,
      waitForProfileSwitch,
      cancelScheduledProfileSave, switchProfile, applyProfileShortcut, updateThumbnail,
      getProfileState, createManagedProfile, renameManagedProfile, deleteManagedProfile,
      setManagedAutoStart, onExtensionStorageChanged, destroy: destroyProfiles
    } = globalThis.StreamCropCropProfiles.create({
      state, video, crop, profileStore, savedProfileKey, viewNavigation, syncShortcutView,
      refreshViewControls, showFeedback, syncThumbnail, renderFrame
    });
    const streamControls = globalThis.StreamCropPlaybackControls.create({
      video, t, showFeedback, onChange: publishMenuState
    });

    function isManualStream() {
      return state.streamVisible && !state.awaitingCrop && !state.restoreCropAfterAd && !state.cropSuspended;
    }

    function hasOnPageUndoFeedback() {
      const current = getFeedback();
      return Boolean(current && !current.target && current.action?.icon === "undo");
    }

    function maybeTeardownAwaitingCrop() {
      if (state.active && state.awaitingCrop && hadMenuOpen && !state.menuOpen && !hasOnPageUndoFeedback()) {
        clearCurrentMode();
      }
    }

    function syncMenuPresence() {
      const open = isMenuOpen();
      if (open) {
        hadMenuOpen = true;
        clearTimeout(menuAttachTimer);
        menuAttachTimer = undefined;
      }
      setMenuOpen(open);
      maybeTeardownAwaitingCrop();
    }

    function setStreamVisible(visible, { automatic = false } = {}) {
      const shouldShowStream = Boolean(visible);
      if (!automatic) state.restoreCropAfterAd = false;
      if (shouldShowStream === state.streamVisible) return;
      state.streamVisible = shouldShowStream;
      syncThumbnail();
      root.dataset.streamCropStreamVisible = String(shouldShowStream);
      canvas.setAttribute("aria-hidden", String(shouldShowStream));
      state.playerLayoutDirty = true;
      applyLayout();
      viewNavigation.sync();
      if (shouldShowStream) {
        cancelScheduledFrame();
      } else {
        viewNavigation.hideHint();
        renderFrame();
        scheduleFrame();
      }
      publishMenuState();
    }

    function syncAdBreakView() {
      if (!state.active || state.cropSuspended || state.cropOffChannel) return;
      if (adBreakPlaying) {
        if (state.streamVisible || state.restoreCropAfterAd || state.menuOpen) return;
        state.restoreCropAfterAd = true;
        setStreamVisible(true, { automatic: true });
        showFeedback(t("Ad break: showing the full stream"));
        return;
      }
      if (!state.restoreCropAfterAd) return;
      state.restoreCropAfterAd = false;
      setStreamVisible(false, { automatic: true });
    }

    function syncShortcutView({ onlyDuringAd = false } = {}) {
      adBreakWatcher.refresh();
      if (onlyDuringAd && !adBreakPlaying) return;
      state.awaitingCrop = false;
      state.restoreCropAfterAd = adBreakPlaying;
      setStreamVisible(adBreakPlaying, { automatic: true });
    }

    function focusedControlKey() {
      if (!root.contains(document.activeElement)) return;
      return Object.keys(focusTargets).find(key => focusTargets[key] === document.activeElement) ?? "root";
    }

    function restoreFocus(key) {
      if (!key) return;
      const target = focusTargets[key];
      (target && !target.hidden ? target : root).focus({ preventScroll: true });
    }

    async function reconnectCrop(nextVideo, nextProfileKey, { profileChanged }) {
      await waitForProfileSwitch().catch(() => {});
      if (!state.active) return;
      const viewingState = {
        streamVisible: state.streamVisible,
        awaitingCrop: state.awaitingCrop,
        restoreCropAfterAd: state.restoreCropAfterAd
      };
      const currentProfileStore = getSerializableProfileStore();
      const currentProfile = currentProfileStore.profiles.find(
        ({ id }) => id === currentProfileStore.activeProfileId
      );

      if (!profileChanged && currentProfile) {
        const focusTarget = document.activeElement === closeSuspendedCrop
          ? (focusBeforeSuspension ?? "root") : focusedControlKey();
        clearCurrentMode();
        startCrop(
          nextVideo,
          currentProfile.crop,
          currentProfile,
          savedProfileKey,
          currentProfileStore,
          { ...viewingState, focusTarget }
        );
        return;
      }

      await persistProfile();
      if (!state.active) return;
      clearCurrentMode();
      await restartSavedMode(nextProfileKey);
    }

    function setCropSuspended(suspended) {
      if (Boolean(suspended) === state.cropSuspended) return;
      if (suspended) focusBeforeSuspension = focusedControlKey();
      const restoreSuspendedFocus = !suspended && document.activeElement === closeSuspendedCrop;
      state.cropSuspended = Boolean(suspended);
      syncCaptions();
      viewNavigation.sync();
      syncThumbnail();
      root.dataset.streamCropSuspendedState = String(state.cropSuspended);
      controls.inert = state.cropSuspended;
      canvas.inert = state.cropSuspended;
      suspendedNotice.hidden = !state.cropSuspended;
      publishMenuState();
      if (!state.cropSuspended) {
        syncAdBreakView();
        if (restoreSuspendedFocus) restoreFocus(focusBeforeSuspension ?? "root");
        scheduleFrame();
        return;
      }
      viewNavigation.hideHint();
      cancelScheduledFrame();
      if (focusBeforeSuspension && !state.menuOpen) closeSuspendedCrop.focus({ preventScroll: true });
    }

    function setCropOffChannel(offChannel) {
      const next = Boolean(offChannel);
      if (next === state.cropOffChannel) return;
      state.cropOffChannel = next;
      viewNavigation.sync();
      publishMenuState();
      if (next) {
        viewNavigation.hideHint();
        root.hidden = true;
        cancelScheduledFrame();
        attachRootToViewport();
        return;
      }
      root.hidden = false;
      state.playerLayoutDirty = true;
      syncAdBreakView();
      applyLayout();
      renderFrame();
      scheduleFrame();
    }

    function announceLayoutResult(message) {
      if (layoutResultAnnouncementFrame !== undefined) {
        cancelAnimationFrame(layoutResultAnnouncementFrame);
      }
      layoutResultStatus.textContent = "";
      layoutResultAnnouncementFrame = requestAnimationFrame(() => {
        layoutResultAnnouncementFrame = undefined;
        if (state.active) layoutResultStatus.textContent = t(message);
      });
    }

    function refreshViewControls() {
      syncThumbnail();
      applyLayout();
      renderFrame();
      publishMenuState();
    }

    function startLayoutEdit(target) {
      cancelScheduledProfileSave();
      const store = getSerializableProfileStore();
      const initialCrop = target === "thumbnail" ? state.thumbnail.crop : { ...crop };
      clearCurrentMode();
      startSelection(findMainVideo() || video, {
        profileStore: store,
        profileKey: savedProfileKey,
        initialCrop,
        target,
        manualStreamOnCancel: isManualStream(),
        restoreOnCancel: !state.awaitingCrop,
        preserveAutoStartSuppression: state.awaitingCrop
      });
    }

    function setViewMode(viewMode) {
      state.viewMode = viewMode === "fullscreen" ? "fullscreen" : "player";
      state.playerLayoutDirty = true;
      syncThumbnail();
      applyLayout();
      renderFrame();
      scheduleProfileSave();
      publishMenuState();
    }

    function exitFullWindow() {
      if (getRootViewMode() !== "fullscreen" || state.cropSuspended || state.cropOffChannel) return;
      setViewMode("player");
      viewNavigation.button.focus({ preventScroll: true });
    }

    function getMenuState() {
      if (state.cropOffChannel) return { view: "starting" };
      return {
        view: "crop",
        channel,
        suspended: state.cropSuspended,
        manualStream: isManualStream(),
        streamVisible: state.streamVisible,
        adBreak: adBreakPlaying,
        busy: state.profileActionInProgress,
        viewMode: state.viewMode,
        profiles: getProfileState(),
        thumbnail: getThumbnailMenuState(),
        stream: streamControls.getState(),
        feedback: getFeedback()
      };
    }

    async function runThumbnailCommand(command) {
      const settings = state.thumbnail;
      if (command === "show-thumbnail" || command === "hide-thumbnail") {
        await updateThumbnail({ ...settings, enabled: command === "show-thumbnail" });
        return DONE;
      }
      if (!settings.enabled) return NOT_READY;
      if (command === "crop-thumbnail") {
        startLayoutEdit("thumbnail");
      } else if (command === "reset-thumbnail-crop") {
        if (settings.crop && await updateThumbnail({ ...settings, crop: null }) && state.active) {
          const cleared = state.thumbnail;
          showFeedback(t("Thumbnail crop removed"), "success", {
            duration: 8000,
            actionLabel: "Undo",
            target: "thumbnail",
            isValid: () => state.active && state.thumbnail === cleared,
            onAction: () => {
              void updateThumbnail({ ...cleared, crop: settings.crop });
            }
          });
        }
      } else if (command === "move-thumbnail") {
        await updateThumbnail({ ...settings, corner: core.getNextThumbnailCorner(settings.corner) });
      } else {
        await updateThumbnail({ ...settings, size: core.getNextThumbnailSize(settings.size) });
      }
      return DONE;
    }

    async function runMenuCommand(message) {
      if (savedProfileKey !== getChannelProfileKey() || state.cropOffChannel) return NOT_READY;
      const { command } = message;
      if (command === "close") {
        dismissCurrentMode();
        return DONE;
      }
      if (command === "feedback-action") {
        runFeedbackAction();
        return DONE;
      }
      if (state.cropSuspended) return BUSY;
      if (command === "toggle-playback") {
        streamControls.togglePlayback();
        return DONE;
      }
      if (command === "toggle-mute") {
        streamControls.toggleMute();
        return DONE;
      }
      if (command === "set-volume") {
        streamControls.setVolume(message.value);
        return DONE;
      }
      if (state.profileActionInProgress) return BUSY;
      switch (command) {
        case "return-to-crop":
          if (!isManualStream()) return NOT_READY;
          returnToCrop(message);
          return DONE;
        case "select-profile":
          return await switchProfile(message.profileId) ? DONE : { ok: false, reason: "storage" };
        case "edit-frame":
          startLayoutEdit("frame");
          return DONE;
        case "create-profile":
          return createManagedProfile(message.name);
        case "rename-profile":
          return renameManagedProfile(message.profileId, message.name);
        case "delete-profile":
          return deleteManagedProfile(message.profileId);
        case "set-auto-start":
          return setManagedAutoStart(message.enabled === true);
        case "set-view-mode":
          setViewMode(message.viewMode);
          return DONE;
        case "show-thumbnail":
        case "hide-thumbnail":
        case "crop-thumbnail":
        case "reset-thumbnail-crop":
        case "move-thumbnail":
        case "resize-thumbnail":
          return runThumbnailCommand(command);
        default:
          return null;
      }
    }

    function onKeyDown(event) {
      if (event.key !== "Escape" || state.cropOffChannel || state.cropSuspended || state.awaitingCrop) return;
      if (!isManualStream() && getRootViewMode() !== "fullscreen") return;
      if (event.composedPath().some(node => node instanceof HTMLElement && (
        node.isContentEditable || node.matches(ESCAPE_CONTEXTS)
      ))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (isManualStream()) {
        returnToCrop();
      } else {
        const focused = document.activeElement === elements.exitFullWindow
          ? viewNavigation.button : document.activeElement;
        setViewMode("player");
        if (root.contains(focused)) focused.focus({ preventScroll: true });
      }
    }

    function onWindowResize() {
      if (getRootViewMode() === "player") schedulePlayerLayoutUpdate();
      else renderFrame();
    }

    function onWindowScroll(event) {
      if (event.target instanceof Node && !event.target.contains(video)) return;
      schedulePlayerLayoutUpdate();
    }

    function onFullscreenChange() {
      state.playerLayoutDirty = true;
      applyLayout();
      renderFrame();
    }

    function onWatchStreamClick() {
      if (state.streamVisible || state.cropSuspended || state.cropOffChannel
        || state.profileActionInProgress) return;
      setStreamVisible(true);
      root.focus({ preventScroll: true });
      viewNavigation.showHint();
    }

    function returnToCrop({ keepFocus = false } = {}) {
      if (state.awaitingCrop) {
        state.awaitingCrop = false;
        setAutoStartSuppressedKey(null);
      }
      setStreamVisible(false);
      if (!keepFocus || getRootViewMode() !== "player") viewNavigation.button.focus({ preventScroll: true });
    }

    const playerResizeObserver = typeof ResizeObserver === "function"
      ? new ResizeObserver(updatePlayerLayoutNow)
      : null;
    const renderVisibilityObserver = typeof IntersectionObserver === "function"
      ? new IntersectionObserver(onRootIntersection, { rootMargin: "200px" })
      : null;

    events.listen(feedbackAction, "click", runFeedbackAction);
    events.listen(closeSuspendedCrop, "click", dismissCurrentMode);
    events.listen(window, "keydown", onKeyDown, true);
    events.listen(window, "resize", onWindowResize);
    events.listen(window, "scroll", onWindowScroll, true);
    events.listen(document, "fullscreenchange", onFullscreenChange);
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
    setCurrentMode({
      activateProfileShortcut: applyProfileShortcut,
      getProfileKey: () => savedProfileKey,
      getMenuState,
      runMenuCommand,
      isAwaitingCrop: () => state.awaitingCrop,
      applyCrop() {
        if (state.awaitingCrop) returnToCrop({ keepFocus: true });
      },
      syncMenuPresence,
      teardown() {
        clearTimeout(menuAttachTimer);
        menuAttachTimer = undefined;
        stopAutoReconnect();
        state.active = false;
        viewNavigation.destroy();
        destroyRender();
        destroyControls();
        if (layoutResultAnnouncementFrame !== undefined) {
          cancelAnimationFrame(layoutResultAnnouncementFrame);
        }
        destroyProfiles();
        adBreakWatcher?.destroy();
        adBreakWatcher = null;
        playerResizeObserver?.disconnect();
        renderVisibilityObserver?.disconnect();
        events.clear();
        streamControls.destroy();
        chrome.storage.onChanged.removeListener(onExtensionStorageChanged);
        root.remove();
      }
    });

    applyLayout();
    syncMenuPresence();
    if (state.awaitingCrop && !hadMenuOpen && !state.menuOpen) {
      menuAttachTimer = setTimeout(() => {
        menuAttachTimer = undefined;
        if (state.active && state.awaitingCrop && !hadMenuOpen && !state.menuOpen && !hasOnPageUndoFeedback()) {
          clearCurrentMode();
        }
      }, MENU_ATTACH_TIMEOUT_MS);
    }
    refreshViewControls();
    if (modeOptions.message) announceLayoutResult(modeOptions.message);
    drawFrame();
    adBreakWatcher = globalThis.StreamCropAdBreak.create({
      onChange(playing) {
        if (!state.active) return;
        adBreakPlaying = playing;
        syncAdBreakView();
        publishMenuState();
      }
    });
    syncAdBreakView();
    restoreFocus(modeOptions.focusTarget);
    return true;
  }

  globalThis.StreamCropCrop = Object.freeze({ start: startCrop });
})();
