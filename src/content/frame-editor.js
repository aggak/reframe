(() => {
  if (globalThis.StreamCropFrameEditor || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const { clamp, normalizeCrop, normalizeProfile } = core;
  const {
    t, ui, getChannelProfileKey, createProfileStore, normalizeProfileStore, showPageToast,
    restartSavedMode, setAutoStartSuppressedKey, setCurrentMode, clearCurrentMode,
    dismissCurrentMode
  } = globalThis.StreamCropSession;
  const { setButtonContent } = ui;
  const { findMainVideo, createAutoReconnectMonitor, getVisibleVideoRect } = globalThis.StreamCropVideo;
  const {
    getExternalProfileChange, getProfileWriteEpoch, enqueueProfileWrite, writeProfileValue,
    beginProfileConflictRecovery
  } = globalThis.StreamCropProfileStorage;
  const startEmptyControls = (...args) => globalThis.StreamCropEmptyControls.start(...args);
  const startCrop = (...args) => globalThis.StreamCropCrop.start(...args);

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
    const {
      root, stage, editorHeader, editorFooter, previewCanvas, selectionSurface, selection,
      selectionResizeHandles, toolbar, cancelSelectionButton, reselectSelectionButton,
      saveSelectionButton, previewButton, instructions, editorTitle, resultCanvas, resultViewport,
      historyTools, undoButton, editorMessage, selectionGeometry, suspendedNotice,
      closeSuspendedSelection
    } = globalThis.StreamCropFrameEditorElements.create({
      editingThumbnail, thumbnailTarget, cropTitle, thumbnailTitle, activeProfile
    });
    document.documentElement.appendChild(root);
    root.showModal();

    let pointerInteraction = null;
    let currentBox = null;
    let toolbarPositionFrame = null;
    let selectionSuspended = false;
    let selectionWaiting = false;
    let selectionOffChannel = false;
    let saving = false;
    const {
      getEditorVideoRect, getPreviewTargetRect, getThumbnailPreviewDimensions,
      syncResultPreviewBounds, drawResultPreview, syncSelectionPreviewBounds, drawReferenceFrame,
      drawSelectionPreview, cancelSelectionPreview
    } = globalThis.StreamCropFrameEditorPreview.create({
      video, root, stage, previewCanvas, selectionSurface, resultCanvas, resultViewport,
      activeProfile, thumbnailTarget, profileContext, getCurrentSelectionCrop,
      getState: () => ({ previewing, videoRect })
    });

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
          await restartSavedMode(getChannelProfileKey());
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
      await restartSavedMode(nextProfileKey);
    }

    function setSelectionWaiting(waiting) {
      selectionWaiting = Boolean(waiting);
      syncSelectionSuspended();
    }

    function setSelectionOffChannel(offChannel) {
      selectionOffChannel = Boolean(offChannel);
      syncSelectionSuspended();
    }

    function syncSelectionSuspended() {
      const suspended = selectionWaiting || selectionOffChannel;
      if (suspended === selectionSuspended) return;
      finishKeyboardInteraction();
      selectionSuspended = suspended;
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
      const profileChange = getExternalProfileChange(changes, areaName, selectionProfileKey);
      if (!profileChange) return;
      void beginProfileConflictRecovery(selectionProfileKey, profileChange.newValue);
      setAutoStartSuppressedKey(selectionProfileKey);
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
      setSuspended: setSelectionWaiting,
      setOffChannel: setSelectionOffChannel
    });
    setCurrentMode({
      manageProfiles: () => ({ ok: false, reason: "selecting" }),
      reveal() {
        queueToolbarPosition();
        (selectionSuspended
          ? closeSuspendedSelection
          : previewing ? previewButton : currentBox
            ? selection
            : selectionSurface
        ).focus({ preventScroll: true });
      },
      teardown() {
        stopAutoReconnect();
        editorResizeObserver.disconnect();
        cancelSelectionPreview();
        if (toolbarPositionFrame !== null) cancelAnimationFrame(toolbarPositionFrame);
        events.clear();
        chrome.storage.onChanged.removeListener(onSelectionStorageChanged);
        if (root.open) root.close();
        root.remove();
      }
    });
  }

  globalThis.StreamCropFrameEditor = Object.freeze({ start: startSelection });
})();
