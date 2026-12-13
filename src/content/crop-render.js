(() => {
  if (globalThis.StreamCropCropRender) return;

  const { getOverlayHost } = globalThis.StreamCropUI;
  const { drawCropFrame } = globalThis.StreamCropVideo;

  function create({ state, elements, video, crop, renderThumbnail }) {
    const { root, canvas } = elements;
    const site = globalThis.StreamCropSites.getCurrentSite();
    const playerHost = video.parentElement instanceof HTMLElement && site.canAttachToParent(video)
      ? video.parentElement
      : null;
    const playerHostInlinePosition = playerHost?.style.position ?? "";
    const playerHostInlineIsolation = playerHost?.style.isolation ?? "";
    let playerHostPositionAdjusted = false;
    let playerHostIsolationAdjusted = false;
    const context = canvas.getContext("2d");
    let frameCallback;
    let animationFrame;
    let lastPlayerLayoutCheck = 0;
    let layoutAnimationFrame;
    let captionObserver;
    let captionMirror;

    function stopCaptions() {
      captionObserver?.disconnect();
      captionObserver = undefined;
      captionMirror?.remove();
      captionMirror = undefined;
    }

    function updateCaptions() {
      const source = playerHost?.querySelector(site.captions);
      const visible = source?.getClientRects().length && getComputedStyle(source).visibility === "visible";
      const text = visible ? source.innerText : "";
      if (captionMirror.textContent !== text) captionMirror.textContent = text;
      captionMirror.hidden = !text.trim();
    }

    function syncCaptions() {
      if (!site.captions || !playerHost || !state.active || state.streamVisible
        || state.cropOffChannel || state.cropSuspended || getRootViewMode() !== "fullscreen") {
        stopCaptions();
        return;
      }
      if (!captionObserver) {
        captionMirror = document.createElement("div");
        captionMirror.dataset.streamCropCaptions = "";
        captionMirror.setAttribute("aria-hidden", "true");
        root.appendChild(captionMirror);
        captionObserver = new MutationObserver((records) => {
          if (records.some(({ target }) => !root.contains(target))) updateCaptions();
        });
        captionObserver.observe(playerHost, {
          subtree: true, childList: true, characterData: true, attributeFilter: ["hidden", "class", "style"]
        });
      }
      updateCaptions();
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
      const host = getOverlayHost();
      if (root.parentElement !== host) host.appendChild(root);
      restorePlayerHostStyles();
      root.style.position = "fixed";
      syncCaptions();
    }

    function getRootViewMode() {
      return state.streamVisible ? "player" : state.viewMode;
    }

    function applyLayout() {
      if (state.cropOffChannel) return;
      const rootViewMode = getRootViewMode();
      const attachedToPlayer = rootViewMode === "player" && attachRootToPlayer();
      if (!attachedToPlayer) attachRootToViewport();
      else syncCaptions();
      root.dataset.streamCropViewMode = rootViewMode;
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
        const scale = window.devicePixelRatio || 1;
        const left = Math.floor(box.left * scale) / scale;
        const top = Math.floor(box.top * scale) / scale;
        const right = Math.ceil(box.right * scale) / scale;
        const bottom = Math.ceil(box.bottom * scale) / scale;
        Object.assign(root.style, {
          left: `${hostBox ? left - hostBox.left + (playerHost?.scrollLeft ?? 0) : left}px`,
          top: `${hostBox ? top - hostBox.top + (playerHost?.scrollTop ?? 0) : top}px`,
          width: `${right - left}px`,
          height: `${bottom - top}px`,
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

      drawCropFrame(targetCanvas, targetContext, video, crop);
    }

    function renderFrame() {
      if (!state.active || state.cropOffChannel) return;
      if (getRootViewMode() === "player" && state.playerLayoutDirty) applyLayout();
      if (state.streamVisible || document.hidden
        || (getRootViewMode() === "player" && !state.renderingVisible)) return;
      renderCanvasFrame(canvas, context, root.clientWidth, root.clientHeight, window.devicePixelRatio || 1);
      renderThumbnail();
    }

    function syncPlayerLayout() {
      if (!state.active || state.cropOffChannel || getRootViewMode() !== "player") return;
      if (state.playerLayoutDirty) applyLayout();
      if (state.streamVisible || document.hidden || !state.renderingVisible) return;
      const pixelRatio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(root.clientWidth * pixelRatio));
      const height = Math.max(1, Math.round(root.clientHeight * pixelRatio));
      if (canvas.width !== width || canvas.height !== height) {
        renderCanvasFrame(canvas, context, root.clientWidth, root.clientHeight, pixelRatio);
        renderThumbnail();
      }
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
        syncPlayerLayout();
      });
    }

    function updatePlayerLayoutNow() {
      state.playerLayoutDirty = true;
      if (!state.active || getRootViewMode() !== "player") return;
      if (layoutAnimationFrame !== undefined) {
        cancelAnimationFrame(layoutAnimationFrame);
        layoutAnimationFrame = undefined;
      }
      renderFrame();
    }

    function destroy() {
      stopCaptions();
      cancelScheduledFrame();
      if (layoutAnimationFrame !== undefined) cancelAnimationFrame(layoutAnimationFrame);
      restorePlayerHostStyles();
    }

    return {
      attachRootToViewport, getRootViewMode, applyLayout, renderFrame, drawFrame, scheduleFrame,
      cancelScheduledFrame, onDocumentVisibilityChange, onRootIntersection,
      schedulePlayerLayoutUpdate, updatePlayerLayoutNow, syncCaptions, destroy
    };
  }

  globalThis.StreamCropCropRender = Object.freeze({ create });
})();
