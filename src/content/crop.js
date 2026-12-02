(() => {
  if (globalThis.StreamCropCrop || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const { normalizeCrop, normalizeProfile, createDefaultThumbnail } = core;
  const {
    t, ui, getChannelProfileKey, createProfileStore, normalizeProfileStore, restartSavedMode,
    setCurrentMode, clearCurrentMode, dismissCurrentMode
  } = globalThis.StreamCropSession;
  const { createIcon, setButtonContent, createButton } = ui;
  const { getOverlayHost, isPointInside } = globalThis.StreamCropUI;
  const { findMainVideo, createAutoReconnectMonitor } = globalThis.StreamCropVideo;
  const startEmptyControls = (...args) => globalThis.StreamCropEmptyControls.start(...args);
  const startSelection = (...args) => globalThis.StreamCropFrameEditor.start(...args);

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
    const activeStoredProfile = profileStore.profiles
      .find(({ id }) => id === profileStore.activeProfileId);
    Object.assign(activeStoredProfile, initialProfile, { crop: { ...crop } });

    const elements = globalThis.StreamCropCropElements.create();
    const {
      root, canvas, controls, menuToggle, controlPanel, panelHeader, profileRow, streamRow, status,
      layoutResultStatus, feedbackAction, profileSwitcher, playPauseStream, muteStream, volumeInput,
      volumeValue, layoutToggle, displaySection, expandWindowLabel, expandWindowInput,
      expandWindowDescription, thumbnailRows, close, suspendedNotice, closeSuspendedCrop
    } = elements;
    getOverlayHost().appendChild(root);

    const state = {
      thumbnail: structuredClone(activeStoredProfile.thumbnail ?? createDefaultThumbnail()),
      secondaryThumbnail: structuredClone(normalizeProfile(activeStoredProfile).secondaryThumbnail),
      thumbnailPlacement: modeOptions.thumbnailPlacement ?? {},
      lastThumbnailFrame: -Infinity,
      active: true,
      zoom: activeStoredProfile.zoom,
      viewMode: activeStoredProfile.viewMode,
      fitMode: activeStoredProfile.fitMode,
      feedbackVisible: false,
      controlsPinned: false,
      streamVisible: false,
      menuOpen: false,
      cropSuspended: false,
      cropOffChannel: false,
      profileActionInProgress: false,
      profileBusyFocusOrigin: null,
      menuSections: null,
      restoreCropAfterAd: false,
      playerLayoutDirty: true,
      renderingVisible: true
    };
    let controlsRevealFrame;
    let layoutResultAnnouncementFrame;
    let adBreakWatcher = null;
    let adBreakPlaying = false;
    const pointerCanHover = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const shouldDisableProfileControl = (control) => (
      state.profileActionInProgress && control !== state.profileBusyFocusOrigin
    );
    const viewNavigation = globalThis.StreamCropViewNavigation.create({
      root, video, t, createButton,
      getState: () => ({ streamVisible: state.streamVisible, menuOpen: state.menuOpen,
        feedbackVisible: state.feedbackVisible,
        manualStream: state.streamVisible && !state.restoreCropAfterAd && !state.cropSuspended,
        unavailable: !state.active || state.cropSuspended || state.cropOffChannel
          || state.profileActionInProgress }),
      dismissMenu: () => {
        if (!state.menuOpen) return false;
        setMenuOpen(false);
        root.focus({ preventScroll: true });
        return true;
      },
      revealStream: onWatchStreamClick,
      returnToCrop: onReturnToCropClick
    });
    const {
      showControls, hideControls, pinControls, releaseControls, onControlsFocusOut,
      onFeedbackActionClick, showFeedback, syncActionShortcut, updateMenuToggle,
      positionControlPanel, requestControlPanelReposition, setMenuOpen, onControlPanelToggle,
      destroy: destroyControls
    } = globalThis.StreamCropCropControls.create({
      state, elements, viewNavigation, syncAdBreakView
    });
    const {
      getThumbnailLayoutBounds, measureThumbnailLayout, syncThumbnailControls, renderThumbnail
    } = globalThis.StreamCropCropThumbnails.create({
      state, elements, video, shouldDisableProfileControl
    });
    const {
      attachRootToViewport, getRootViewMode, applyLayout, renderFrame, drawFrame, scheduleFrame,
      cancelScheduledFrame, onDocumentVisibilityChange, onRootIntersection,
      schedulePlayerLayoutUpdate, destroy: destroyRender
    } = globalThis.StreamCropCropRender.create({
      state, elements, video, crop, requestControlPanelReposition, renderThumbnail
    });
    const {
      getSerializableProfileStore, persistProfile, persistProfileWithFeedback, scheduleProfileSave,
      cancelScheduledProfileSave, renderProfileOptions, syncProfileChoicesDisabled,
      applyProfileShortcut, updateThumbnail, getProfileState, announceProfileState,
      handleProfileManagementMessage, onProfileSwitcherChange, onExtensionStorageChanged,
      destroy: destroyProfiles
    } = globalThis.StreamCropCropProfiles.create({
      state, elements, video, crop, profileStore, savedProfileKey, viewNavigation,
      shouldDisableProfileControl, syncDisplayControls, setStreamVisible, refreshViewControls,
      hideControls, releaseControls, showFeedback, measureThumbnailLayout, syncThumbnailControls,
      renderFrame
    });

    function syncDisplayControls() {
      expandWindowInput.checked = state.viewMode === "fullscreen";
      syncThumbnailControls();
    }

    function setStreamVisible(visible, { automatic = false } = {}) {
      const shouldShowStream = Boolean(visible);
      if (!automatic) state.restoreCropAfterAd = false;
      if (shouldShowStream === state.streamVisible) return;
      if (shouldShowStream) setMenuOpen(false);
      state.streamVisible = shouldShowStream;
      syncThumbnailControls();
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
      if (!controls.contains(event.target)) {
        if (state.menuOpen) {
          setMenuOpen(false);
        } else {
          releaseControls();
        }
      }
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
      if (viewNavigation.button.contains(event.target)) return;
      if (state.menuOpen && !controls.contains(event.target)) setMenuOpen(false);
    }

    async function reconnectCrop(nextVideo, nextProfileKey, { profileChanged }) {
      const viewingState = { streamVisible: state.streamVisible,
        restoreCropAfterAd: state.restoreCropAfterAd, menuOpen: state.menuOpen,
        menuView: state.menuSections?.view, thumbnailPlacement: state.thumbnailPlacement };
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
      syncThumbnailControls();
      root.dataset.streamCropSuspendedState = String(state.cropSuspended);
      controls.inert = state.cropSuspended;
      canvas.inert = state.cropSuspended;
      suspendedNotice.hidden = !state.cropSuspended;
      if (!state.cropSuspended) {
        syncAdBreakView();
        scheduleFrame();
        return;
      }
      cancelScheduledFrame();
      if (root.isConnected) closeSuspendedCrop.focus({ preventScroll: true });
    }

    function setCropOffChannel(offChannel) {
      const next = Boolean(offChannel);
      if (next === state.cropOffChannel) return;
      state.cropOffChannel = next;
      viewNavigation.sync();
      if (next) {
        setMenuOpen(false);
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

    function updateStatus() {
      if (state.menuSections) return;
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
        if (state.active) layoutResultStatus.textContent = t(message);
      });
    }

    function syncControlSectionsVisibility() {
      const singleProfile = profileStore.profiles.length <= 1;
      profileSwitcher.hidden = singleProfile;
    }

    function refreshViewControls() {
      syncProfileChoicesDisabled();
      expandWindowInput.disabled = state.cropSuspended || state.profileActionInProgress;
      syncDisplayControls();
      syncControlSectionsVisibility();
      applyLayout();
      if (state.menuOpen) setMenuOpen(true);
      updateStatus();
      renderFrame();
      showControls();
      positionControlPanel({ reanchor: true });
    }

    function startLayoutEdit(target = "frame") {
      if (state.cropSuspended || state.profileActionInProgress) return;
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
        returnMenuView: target === "secondaryThumbnail" ? "display" : "",
        restoreOnCancel: true
      });
    }

    function onKeyDown(event) {
      if (event.key !== "Escape" || state.cropOffChannel) return;
      if (state.menuOpen && getComputedStyle(expandWindowDescription).visibility === "visible") {
        expandWindowLabel.dataset.streamCropHintDismissed = "true";
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (state.menuOpen && state.menuSections?.escape()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (state.streamVisible && !state.restoreCropAfterAd && !state.cropSuspended) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setStreamVisible(false);
        viewNavigation.button.focus({ preventScroll: true });
        return;
      }
      if (state.menuOpen) {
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
      if (state.menuOpen) requestControlPanelReposition({ reanchor: true });
      if (getRootViewMode() === "fullscreen") {
        renderFrame();
      }
    }

    function onWindowScroll(event) {
      if (event.target instanceof Node && !event.target.contains(video)) return;
      schedulePlayerLayoutUpdate();
      if (state.menuOpen) requestControlPanelReposition({ reanchor: true });
    }

    function onFullscreenChange() {
      state.playerLayoutDirty = true;
      applyLayout();
      renderFrame();
      if (!state.menuOpen) return;
      setMenuOpen(true);
      requestControlPanelReposition({ reanchor: true });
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

    function onMenuToggleClick(event) {
      const shouldOpen = !state.menuOpen;
      setMenuOpen(shouldOpen);
      if (!shouldOpen && event.detail > 0 && document.activeElement === menuToggle) {
        menuToggle.blur();
      }
    }

    function onExpandWindowClick(event) {
      if (state.cropSuspended || state.profileActionInProgress) return;
      state.viewMode = expandWindowInput.checked ? "fullscreen" : "player";
      state.playerLayoutDirty = true;
      syncDisplayControls();
      applyLayout();
      renderFrame();
      scheduleProfileSave();
      setMenuOpen(false, { restoreFocus: event.detail === 0 });
      if (event.detail > 0) root.focus({ preventScroll: true });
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
      const settings = () => row.key === "thumbnail" ? state.thumbnail : state.secondaryThumbnail;
      events.listen(row.input, "change", () => {
        if (state.cropSuspended || state.profileActionInProgress) {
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
      manageProfiles: handleProfileManagementMessage,
      updateMenuProfiles: (profileState) => state.menuSections?.update(profileState),
      reveal({ expandMenu = true } = {}) {
        if (state.streamVisible) setStreamVisible(false);
        state.menuSections?.show("");
        void syncActionShortcut();
        if (!expandMenu) {
          setMenuOpen(false);
          hideControls();
          return;
        }
        setMenuOpen(true);
        showControls();
        requestAnimationFrame(() => {
          if (!state.active) return;
          if (state.cropSuspended) {
            closeSuspendedCrop.focus({ preventScroll: true });
          } else {
            layoutToggle.focus({ preventScroll: true });
          }
        });
      },
      teardown() {
        stopAutoReconnect();
        state.active = false;
        viewNavigation.destroy();
        state.menuSections?.destroy();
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
        profileSwitcher.replaceChildren();
        events.clear();
        streamControls.destroy();
        chrome.storage.onChanged.removeListener(onExtensionStorageChanged);
        root.remove();
      }
    });

    state.menuSections = globalThis.StreamCropControlMenu.create({
      panel: controlPanel, header: panelHeader, title: status,
      homeElements: [streamRow, layoutToggle, close], profileRow, displaySection,
      getProfileState, request: handleProfileManagementMessage, createButton, createIcon, t,
      onUpdate: () => { if (state.menuOpen) requestControlPanelReposition(); }
    });
    streamControls.sync();
    renderProfileOptions();
    applyLayout();
    setMenuOpen(modeOptions.menuOpen === true);
    if (modeOptions.menuOpen && modeOptions.menuView) state.menuSections.show(modeOptions.menuView);
    if (modeOptions.streamVisible) setStreamVisible(true);
    state.restoreCropAfterAd = modeOptions.restoreCropAfterAd === true;
    viewNavigation.sync();
    refreshViewControls();
    announceProfileState();
    if (modeOptions?.persistOnStart !== false) void persistProfileWithFeedback();
    if (modeOptions?.message) announceLayoutResult(modeOptions.message);
    showControls();
    void syncActionShortcut();
    drawFrame();
    if (modeOptions.focusAfterEdit) {
      if (modeOptions.menuView) state.menuSections.show(modeOptions.menuView, { focus: true });
      else root.focus({ preventScroll: true });
    }
    adBreakWatcher = globalThis.StreamCropAdBreak.create({
      onChange(playing) {
        if (!state.active) return;
        adBreakPlaying = playing;
        syncAdBreakView();
        viewNavigation.sync();
      }
    });
    syncAdBreakView();
  }

  globalThis.StreamCropCrop = Object.freeze({ start: startCrop });
})();
