(() => {
  if (globalThis.StreamCropFrameEditorPreview) return;

  const { drawCropFrame, getVideoThumbnailLayout } = globalThis.StreamCropVideo;

  function create({
    video, root, stage, previewCanvas, selectionSurface, resultCanvas, resultViewport,
    activeProfile, thumbnailTarget, profileContext, getCurrentSelectionCrop, getState
  }) {
    let previewFrameCallback = null;
    let previewFrameType = null;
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
      return activeProfile?.viewMode === "fullscreen"
        ? { width: window.innerWidth, height: window.innerHeight }
        : video.getBoundingClientRect();
    }

    function getThumbnailPreviewDimensions(crop = activeProfile?.[thumbnailTarget]?.crop) {
      const target = getPreviewTargetRect();
      const index = thumbnailTarget === "secondaryThumbnail" ? 1 : 0;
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
      const thumbnail = thumbnailTarget ? getThumbnailPreviewDimensions(getCurrentSelectionCrop()) : null;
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
      if (!getState().previewing) return;
      drawCropFrame(resultCanvas, resultContext, video, getCurrentSelectionCrop(), 1, "contain");
    }

    function syncSelectionPreviewBounds() {
      const { videoRect } = getState();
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
        }
      }
    }

    function drawSelectionPreview() {
      if (!root.isConnected) return;
      if (getState().previewing) drawResultPreview();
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

    return {
      getEditorVideoRect, getPreviewTargetRect, getThumbnailPreviewDimensions,
      syncResultPreviewBounds, drawResultPreview, syncSelectionPreviewBounds, drawReferenceFrame,
      drawSelectionPreview, cancelSelectionPreview
    };
  }

  globalThis.StreamCropFrameEditorPreview = Object.freeze({ create });
})();
