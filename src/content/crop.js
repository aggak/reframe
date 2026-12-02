(() => {
  if (globalThis.StreamCropCrop || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const { normalizeCrop, normalizeProfile, createDefaultThumbnail } = core;
  const {
    t, ui, getChannelProfileKey, getProfileKeyChannel, createProfileStore, normalizeProfileStore,
    restartSavedMode, setCurrentMode, clearCurrentMode, dismissCurrentMode, publishMenuState,
    closeMenu, isMenuOpen
  } = globalThis.StreamCropSession;
  const { createButton } = ui;
  const { getOverlayHost, isPointInside } = globalThis.StreamCropUI;
  const { findMainVideo, createAutoReconnectMonitor } = globalThis.StreamCropVideo;
  const startSelection = (...args) => globalThis.StreamCropFrameEditor.start(...args);
  const THUMBNAIL_TARGETS = Object.freeze(["thumbnail", "secondaryThumbnail"]);
  const DONE = Object.freeze({ ok: true });
  const BUSY = Object.freeze({ ok: false, reason: "busy" });
  const NOT_READY = Object.freeze({ ok: false, reason: "not-ready" });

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

    const elements = globalThis.StreamCropCropElements.create();
    const {
      root, canvas, controls, menuToggle, layoutResultStatus, feedbackAction, thumbnails,
      suspendedNotice, closeSuspendedCrop
    } = elements;
    getOverlayHost().appendChild(root);

    const channel = getProfileKeyChannel(savedProfileKey);
    const state = {
      thumbnail: structuredClone(activeStoredProfile.thumbnail ?? createDefaultThumbnail()),
      secondaryThumbnail: structuredClone(normalizeProfile(activeStoredProfile).secondaryThumbnail),
      thumbnailPlacement: modeOptions.thumbnailPlacement ?? {},
      lastThumbnailFrame: -Infinity,
      active: true,
      viewMode: activeStoredProfile.viewMode,
      feedbackVisible: false,
      controlsPinned: false,
      streamVisible: false,
      menuOpen: false,
      cropSuspended: false,
      cropOffChannel: false,
      profileActionInProgress: false,
      restoreCropAfterAd: false,
      playerLayoutDirty: true,
      renderingVisible: true
    };
    let controlsRevealFrame;
    let layoutResultAnnouncementFrame;
    let adBreakWatcher = null;
    let adBreakPlaying = false;
    const pointerCanHover = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const viewNavigation = globalThis.StreamCropViewNavigation.create({
      root, video, t, createButton,
      getState: () => ({ streamVisible: state.streamVisible, menuOpen: state.menuOpen,
        feedbackVisible: state.feedbackVisible,
        manualStream: state.streamVisible && !state.restoreCropAfterAd && !state.cropSuspended,
        unavailable: !state.active || state.cropSuspended || state.cropOffChannel
          || state.profileActionInProgress }),
      dismissMenu: () => {
        if (!state.menuOpen) return false;
        closeMenu();
        return true;
      },
      revealStream: onWatchStreamClick,
      returnToCrop: onReturnToCropClick
    });
    const {
      showControls, hideControls, pinControls, releaseControls, onControlsFocusOut,
      runFeedbackAction, showFeedback, getFeedback, syncActionShortcut, updateMenuToggle,
      setMenuOpen, onMenuTogglePointerDown, onMenuToggleClick, destroy: destroyControls
    } = globalThis.StreamCropCropControls.create({
      state, elements, viewNavigation, syncAdBreakView
    });
    const {
      getThumbnailLayoutBounds, measureThumbnailLayout, syncThumbnails, getThumbnailMenuState,
      renderThumbnail
    } = globalThis.StreamCropCropThumbnails.create({
      state, elements, video, onLayoutChange: publishMenuState
    });
    const {
      attachRootToViewport, getRootViewMode, applyLayout, renderFrame, drawFrame, scheduleFrame,
      cancelScheduledFrame, onDocumentVisibilityChange, onRootIntersection,
      schedulePlayerLayoutUpdate, destroy: destroyRender
    } = globalThis.StreamCropCropRender.create({ state, elements, video, crop, renderThumbnail });
    const {
      getSerializableProfileStore, persistProfile, persistProfileWithFeedback, scheduleProfileSave,
      cancelScheduledProfileSave, switchProfile, applyProfileShortcut, updateThumbnail,
      getProfileState, createManagedProfile, renameManagedProfile, deleteManagedProfile,
      setManagedAutoStart, onExtensionStorageChanged, destroy: destroyProfiles
    } = globalThis.StreamCropCropProfiles.create({
      state, video, crop, profileStore, savedProfileKey, viewNavigation, setStreamVisible,
      refreshViewControls, hideControls, releaseControls, showFeedback, measureThumbnailLayout,
      syncThumbnails, renderFrame
    });
    const streamControls = globalThis.StreamCropPlaybackControls.create({
      video, t, showFeedback, onChange: publishMenuState
    });

    function setStreamVisible(visible, { automatic = false } = {}) {
      const shouldShowStream = Boolean(visible);
      if (!automatic) state.restoreCropAfterAd = false;
      if (shouldShowStream === state.streamVisible) return;
      state.streamVisible = shouldShowStream;
      syncThumbnails();
      state.lastThumbnailFrame = -Infinity;
      root.dataset.streamCropStreamVisible = String(shouldShowStream);
      canvas.setAttribute("aria-hidden", String(shouldShowStream));
      updateMenuToggle();
      viewNavigation.sync();
      state.playerLayoutDirty = true;
      applyLayout();
      if (shouldShowStream) {
        cancelScheduledFrame();
      } else {
        renderFrame();
        scheduleFrame();
      }
      releaseControls();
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

    function onRootPointerDown(event) {
      if (!controls.contains(event.target)) releaseControls();
    }

    function onDocumentPointerMove(event) {
      if (!pointerCanHover || state.controlsPinned || state.cropOffChannel
        || controlsRevealFrame !== undefined) return;
      if (!isPointInside(root, event.clientX, event.clientY)) return;
      controlsRevealFrame = requestAnimationFrame(() => {
        controlsRevealFrame = undefined;
        if (state.active) showControls();
      });
    }

    function onDocumentPointerDown(event) {
      if (isPointInside(root, event.clientX, event.clientY)) showControls();
    }

    async function reconnectCrop(nextVideo, nextProfileKey, { profileChanged }) {
      const viewingState = { streamVisible: state.streamVisible,
        restoreCropAfterAd: state.restoreCropAfterAd, thumbnailPlacement: state.thumbnailPlacement };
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
      if (!state.active) return;
      clearCurrentMode();
      await restartSavedMode(nextProfileKey);
    }

    function setCropSuspended(suspended) {
      if (Boolean(suspended) === state.cropSuspended) return;
      state.cropSuspended = Boolean(suspended);
      viewNavigation.sync();
      syncThumbnails();
      root.dataset.streamCropSuspendedState = String(state.cropSuspended);
      controls.inert = state.cropSuspended;
      canvas.inert = state.cropSuspended;
      suspendedNotice.hidden = !state.cropSuspended;
      publishMenuState();
      if (!state.cropSuspended) {
        syncAdBreakView();
        scheduleFrame();
        return;
      }
      cancelScheduledFrame();
      if (root.isConnected && !state.menuOpen) closeSuspendedCrop.focus({ preventScroll: true });
    }

    function setCropOffChannel(offChannel) {
      const next = Boolean(offChannel);
      if (next === state.cropOffChannel) return;
      state.cropOffChannel = next;
      viewNavigation.sync();
      publishMenuState();
      if (next) {
        hideControls();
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
      syncThumbnails();
      applyLayout();
      renderFrame();
      showControls();
      publishMenuState();
    }

    function startLayoutEdit(target) {
      cancelScheduledProfileSave();
      const store = getSerializableProfileStore();
      const initialCrop = target === "secondaryThumbnail" ? state.secondaryThumbnail.crop
        : target === "thumbnail" ? state.thumbnail.crop : { ...crop };
      const thumbnailTopInset = getThumbnailLayoutBounds().topRightInset;
      clearCurrentMode();
      startSelection(findMainVideo() || video, {
        thumbnailTopInset,
        thumbnailPlacement: state.thumbnailPlacement,
        profileStore: store,
        profileKey: savedProfileKey,
        initialCrop,
        target,
        restoreOnCancel: true
      });
    }

    function setViewMode(viewMode) {
      state.viewMode = viewMode === "fullscreen" ? "fullscreen" : "player";
      state.playerLayoutDirty = true;
      syncThumbnails();
      applyLayout();
      renderFrame();
      scheduleProfileSave();
      publishMenuState();
    }

    function getMenuState() {
      if (state.cropOffChannel) return { view: "starting" };
      return {
        view: "crop",
        channel,
        suspended: state.cropSuspended,
        busy: state.profileActionInProgress,
        viewMode: state.viewMode,
        profiles: getProfileState(),
        thumbnails: getThumbnailMenuState(),
        stream: streamControls.getState(),
        feedback: getFeedback()
      };
    }

    async function runThumbnailCommand(command, target) {
      const settings = target === "thumbnail" ? state.thumbnail : state.secondaryThumbnail;
      if (command === "show-thumbnail" || command === "hide-thumbnail") {
        await updateThumbnail({ ...settings, enabled: command === "show-thumbnail" }, target);
        return DONE;
      }
      if (!settings.enabled) return NOT_READY;
      if (command === "crop-thumbnail") {
        startLayoutEdit(target);
      } else if (command === "reset-thumbnail-crop") {
        if (settings.crop) await updateThumbnail({ ...settings, crop: null }, target);
      } else if (command === "move-thumbnail") {
        await updateThumbnail(settings, target, { advance: true });
      } else {
        await updateThumbnail({ ...settings, size: core.getNextThumbnailSize(settings.size) }, target);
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
      if (command === "mark-thumbnails") {
        root.dataset.streamCropThumbnailMarkers = String(message.visible === true);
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
          return THUMBNAIL_TARGETS.includes(message.target)
            ? runThumbnailCommand(command, message.target) : null;
        default:
          return null;
      }
    }

    function onKeyDown(event) {
      if (event.key !== "Escape" || state.cropOffChannel) return;
      if (state.streamVisible && !state.restoreCropAfterAd && !state.cropSuspended) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setStreamVisible(false);
        viewNavigation.button.focus({ preventScroll: true });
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
      if (getRootViewMode() === "fullscreen") {
        renderFrame();
      }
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

    function onWatchStreamClick(event) {
      if (state.streamVisible || state.cropSuspended || state.cropOffChannel
        || state.profileActionInProgress) return;
      setStreamVisible(true);
      viewNavigation.focusStream(event.detail === 0);
    }

    function onReturnToCropClick(event) {
      if (!state.streamVisible) return;
      event.stopPropagation();
      setStreamVisible(false);
      (event.detail === 0 ? viewNavigation.button : root).focus({ preventScroll: true });
    }

    const playerResizeObserver = typeof ResizeObserver === "function"
      ? new ResizeObserver(schedulePlayerLayoutUpdate)
      : null;
    const renderVisibilityObserver = typeof IntersectionObserver === "function"
      ? new IntersectionObserver(onRootIntersection, { rootMargin: "200px" })
      : null;

    events.listen(menuToggle, "pointerdown", onMenuTogglePointerDown);
    events.listen(menuToggle, "click", onMenuToggleClick);
    events.listen(feedbackAction, "click", runFeedbackAction);
    events.listen(closeSuspendedCrop, "click", dismissCurrentMode);
    for (const { button } of thumbnails) {
      events.listen(button, "click", onWatchStreamClick);
    }
    events.listen(root, "pointerdown", onRootPointerDown);
    events.listen(controls, "pointerdown", pinControls);
    events.listen(controls, "pointerenter", showControls);
    events.listen(controls, "pointerleave", showControls);
    events.listen(controls, "focusin", pinControls);
    events.listen(controls, "focusout", onControlsFocusOut);
    events.listen(window, "keydown", onKeyDown, true);
    events.listen(window, "resize", onWindowResize);
    events.listen(window, "scroll", onWindowScroll, true);
    events.listen(document, "fullscreenchange", onFullscreenChange);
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
    setCurrentMode({
      activateProfileShortcut: applyProfileShortcut,
      getMenuState,
      runMenuCommand,
      syncMenuPresence() {
        setMenuOpen(isMenuOpen());
        if (!state.menuOpen) root.dataset.streamCropThumbnailMarkers = "false";
      },
      reveal() {
        if (state.streamVisible) setStreamVisible(false);
        void syncActionShortcut();
        showControls();
      },
      teardown() {
        stopAutoReconnect();
        state.active = false;
        viewNavigation.destroy();
        destroyRender();
        if (controlsRevealFrame !== undefined) cancelAnimationFrame(controlsRevealFrame);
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
    updateMenuToggle();
    setMenuOpen(isMenuOpen());
    if (modeOptions.streamVisible) setStreamVisible(true);
    state.restoreCropAfterAd = modeOptions.restoreCropAfterAd === true;
    viewNavigation.sync();
    refreshViewControls();
    if (modeOptions.persistOnStart !== false) void persistProfileWithFeedback();
    if (modeOptions.message) announceLayoutResult(modeOptions.message);
    void syncActionShortcut();
    drawFrame();
    if (modeOptions.focusAfterEdit) root.focus({ preventScroll: true });
    adBreakWatcher = globalThis.StreamCropAdBreak.create({
      onChange(playing) {
        if (!state.active) return;
        adBreakPlaying = playing;
        syncAdBreakView();
        viewNavigation.sync();
      }
    });
    syncAdBreakView();
    return true;
  }

  globalThis.StreamCropCrop = Object.freeze({ start: startCrop });
})();
