(() => {
  if (globalThis.StreamCropCropRender) return;

  const { getOverlayHost } = globalThis.StreamCropUI;
  const { drawCropFrame } = globalThis.StreamCropVideo;

  function create({
    state, elements, video, crop, requestControlPanelReposition, renderThumbnail
  }) {
    const { root, canvas } = elements;
    const playerHost = video.parentElement instanceof HTMLElement ? video.parentElement : null;
    const playerHostInlinePosition = playerHost?.style.position ?? "";
    const playerHostInlineIsolation = playerHost?.style.isolation ?? "";
    let playerHostPositionAdjusted = false;
    let playerHostIsolationAdjusted = false;
    const context = canvas.getContext("2d");
    let frameCallback;
    let animationFrame;
    let lastPlayerLayoutCheck = 0;
    let layoutAnimationFrame;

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
      const host = getOverlayHost();
      if (root.parentElement !== host) host.appendChild(root);
      restorePlayerHostStyles();
      root.style.position = "fixed";
    }

    function getRootViewMode() {
      return state.streamVisible ? "player" : state.viewMode;
    }

    function applyLayout() {
      if (state.cropOffChannel) return;
      const rootViewMode = getRootViewMode();
      const attachedToPlayer = rootViewMode === "player" && attachRootToPlayer();
      if (!attachedToPlayer) attachRootToViewport();
      const box = rootViewMode === "player" ? video.getBoundingClientRect() : null;
      const hostBox = box && playerHost?.getBoundingClientRect();
      const borderRadius = box && (getComputedStyle(video).borderRadius || "0");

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
        Object.assign(root.style, {
          left: `${hostBox ? box.left - hostBox.left + (playerHost?.scrollLeft ?? 0) : box.left}px`,
          top: `${hostBox ? box.top - hostBox.top + (playerHost?.scrollTop ?? 0) : box.top}px`,
          width: `${box.width}px`,
          height: `${box.height}px`,
          borderRadius
        });
        state.playerLayoutDirty = false;
        lastPlayerLayoutCheck = performance.now();
        return;
      }
    }

    function renderCanvasFrame(targetCanvas, targetContext, cssWidth, cssHeight, pixelRatio = 1) {
      if (!targetContext) return;
      const width = Math.max(1, Math.round(cssWidth * pixelRatio));
      const height = Math.max(1, Math.round(cssHeight * pixelRatio));

      if (targetCanvas.width !== width || targetCanvas.height !== height) {
        targetCanvas.width = width;
        targetCanvas.height = height;
      }

      drawCropFrame(targetCanvas, targetContext, video, crop, state.zoom, state.fitMode);
    }

    function renderFrame() {
      if (!state.active || state.cropOffChannel) return;
      if (getRootViewMode() === "player" && state.playerLayoutDirty) applyLayout();
      if (state.streamVisible) return;
      renderCanvasFrame(canvas, context, root.clientWidth, root.clientHeight, window.devicePixelRatio || 1);
      renderThumbnail();
    }

    function drawFrame(timestamp = performance.now()) {
      frameCallback = undefined;
      animationFrame = undefined;
      if (!state.active) return;
      if (getRootViewMode() === "player" && timestamp - lastPlayerLayoutCheck >= 1000) {
        state.playerLayoutDirty = true;
      }
      renderFrame();
      scheduleFrame();
    }

    function requestNextVideoFrame() {
      if (!state.active) return;
      if (typeof video.requestVideoFrameCallback === "function") {
        frameCallback = video.requestVideoFrameCallback(drawFrame);
      } else {
        animationFrame = requestAnimationFrame(drawFrame);
      }
    }

    function scheduleFrame() {
      if (!state.active || frameCallback !== undefined || animationFrame !== undefined) return;
      if (document.hidden || !state.renderingVisible || state.streamVisible || state.cropSuspended
        || state.cropOffChannel) return;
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
      state.renderingVisible = entry.isIntersecting;
      if (!state.renderingVisible) {
        cancelScheduledFrame();
        return;
      }
      renderFrame();
      scheduleFrame();
    }

    function schedulePlayerLayoutUpdate() {
      state.playerLayoutDirty = true;
      if (!state.active || getRootViewMode() !== "player" || layoutAnimationFrame !== undefined) return;
      layoutAnimationFrame = requestAnimationFrame(() => {
        layoutAnimationFrame = undefined;
        renderFrame();
        if (state.menuOpen) requestControlPanelReposition({ reanchor: true });
      });
    }

    function destroy() {
      cancelScheduledFrame();
      if (layoutAnimationFrame !== undefined) cancelAnimationFrame(layoutAnimationFrame);
      restorePlayerHostStyles();
    }

    return {
      attachRootToViewport, getRootViewMode, applyLayout, renderFrame, drawFrame, scheduleFrame,
      cancelScheduledFrame, onDocumentVisibilityChange, onRootIntersection,
      schedulePlayerLayoutUpdate, destroy
    };
  }

  globalThis.StreamCropCropRender = Object.freeze({ create });
})();
