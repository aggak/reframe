(() => {
  if (globalThis.StreamCropCropThumbnails || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const { drawCropFrame, getVideoThumbnailLayout } = globalThis.StreamCropVideo;

  function create({ state, elements, video, onLayoutChange }) {
    const { root, controls, quickActions, thumbnails } = elements;
    const contexts = thumbnails.map(({ canvas }) => canvas.getContext("2d"));
    let thumbnailLayoutSize = "";
    let renderedThumbnailLayout = "";

    function getSettings() {
      return [state.thumbnail, state.secondaryThumbnail];
    }

    function getThumbnailLayoutBounds() {
      const bounds = { width: root.clientWidth, height: root.clientHeight,
        topRightInset: Math.max(12, controls.offsetTop + quickActions.offsetHeight + 10) };
      const size = `${bounds.width},${bounds.height},${bounds.topRightInset}`;
      if (thumbnailLayoutSize && thumbnailLayoutSize !== size) state.thumbnailPlacement = {};
      thumbnailLayoutSize = size;
      return bounds;
    }

    function measureThumbnailLayout(settings = getSettings(), options) {
      const bounds = getThumbnailLayoutBounds();
      return getVideoThumbnailLayout(video, settings, bounds, options ?? state.thumbnailPlacement);
    }

    function nextThumbnailLayout(index, layout) {
      const settings = getSettings();
      const corner = layout[index]?.corner ?? settings[index].corner;
      settings[index] = { ...settings[index], corner: core.getNextThumbnailCorner(corner) };
      return measureThumbnailLayout(settings, { anchor: 1 - index,
        anchorCorner: layout[1 - index]?.corner, skipCorner: corner });
    }

    function syncThumbnails(layout = measureThumbnailLayout()) {
      for (const [index, settings] of getSettings().entries()) {
        const { button } = thumbnails[index];
        button.dataset.streamCropThumbnailCorner = layout[index]?.corner
          ?? core.normalizeThumbnailCorner(settings.corner);
        button.hidden = !settings.enabled || state.streamVisible || state.cropSuspended;
      }
    }

    function getThumbnailMenuState() {
      const layout = measureThumbnailLayout();
      return getSettings().map((settings, index) => {
        const corner = layout[index]?.corner ?? core.normalizeThumbnailCorner(settings.corner);
        return {
          key: thumbnails[index].key,
          enabled: settings.enabled,
          cropped: Boolean(settings.crop),
          corner,
          nextCorner: nextThumbnailLayout(index, layout)[index]?.corner
            ?? core.getNextThumbnailCorner(corner),
          size: core.normalizeThumbnailSize(settings.size)
        };
      });
    }

    function renderThumbnail() {
      if (document.hidden || !state.renderingVisible
        || thumbnails.every(({ button }) => button.hidden)) return;
      const layout = measureThumbnailLayout();
      const signature = JSON.stringify(layout);
      if (signature !== renderedThumbnailLayout) {
        renderedThumbnailLayout = signature;
        state.lastThumbnailFrame = -Infinity;
        for (const [index, { button }] of thumbnails.entries()) {
          const box = layout[index];
          if (!box) continue;
          Object.assign(button.style, { left: `${box.x}px`, top: `${box.y}px`, right: "auto", bottom: "auto",
            width: `${box.width}px`, height: `${box.height}px` });
        }
        syncThumbnails(layout);
        onLayoutChange();
      }
      const now = performance.now();
      if (now - state.lastThumbnailFrame < 1000 / 15) return;
      state.lastThumbnailFrame = now;
      for (const [index, settings] of getSettings().entries()) {
        const { button, canvas } = thumbnails[index];
        const context = contexts[index];
        const box = layout[index];
        if (button.hidden || !context || !box) continue;
        const area = settings.crop ?? { x: 0, y: 0, width: 1, height: 1 };
        const pixels = Math.min(window.devicePixelRatio || 1, 1.5);
        const bufferWidth = Math.max(1, Math.round(box.width * pixels));
        const bufferHeight = Math.max(1, Math.round(box.height * pixels));
        if (canvas.width !== bufferWidth) canvas.width = bufferWidth;
        if (canvas.height !== bufferHeight) canvas.height = bufferHeight;
        drawCropFrame(canvas, context, video, area);
      }
    }

    return {
      getThumbnailLayoutBounds, measureThumbnailLayout, syncThumbnails, getThumbnailMenuState,
      renderThumbnail
    };
  }

  globalThis.StreamCropCropThumbnails = Object.freeze({ create });
})();
