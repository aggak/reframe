(() => {
  if (globalThis.StreamCropCropThumbnails || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const { t, ui } = globalThis.StreamCropSession;
  const { setButtonContent } = ui;
  const { drawCropFrame, getVideoThumbnailLayout } = globalThis.StreamCropVideo;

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

  function create({ state, elements, video, shouldDisableProfileControl }) {
    const { root, controls, quickActions, thumbnailRows } = elements;
    const [{ button: thumbnailButton, canvas: thumbnailCanvas },
      { button: secondaryThumbnailButton, canvas: secondaryThumbnailCanvas }] = thumbnailRows;
    const thumbnailContext = thumbnailCanvas.getContext("2d");
    const secondaryThumbnailContext = secondaryThumbnailCanvas.getContext("2d");
    let thumbnailLayoutSize = "";
    let renderedThumbnailLayout = "";

    function getThumbnailLayoutBounds() {
      const bounds = { width: root.clientWidth, height: root.clientHeight,
        topRightInset: Math.max(12, controls.offsetTop + quickActions.offsetHeight + 10) };
      const size = `${bounds.width},${bounds.height},${bounds.topRightInset}`;
      if (thumbnailLayoutSize && thumbnailLayoutSize !== size) state.thumbnailPlacement = {};
      thumbnailLayoutSize = size;
      return bounds;
    }

    function measureThumbnailLayout(settings = [state.thumbnail, state.secondaryThumbnail], options) {
      const bounds = getThumbnailLayoutBounds();
      return getVideoThumbnailLayout(video, settings, bounds, options ?? state.thumbnailPlacement);
    }

    function nextThumbnailLayout(index, layout) {
      const settings = [state.thumbnail, state.secondaryThumbnail];
      const corner = layout[index]?.corner ?? settings[index].corner;
      settings[index] = { ...settings[index], corner: core.getNextThumbnailCorner(corner) };
      return measureThumbnailLayout(settings, { anchor: 1 - index,
        anchorCorner: layout[1 - index]?.corner, skipCorner: corner });
    }

    function syncThumbnailControls(layout = measureThumbnailLayout()) {
      const nextLayouts = thumbnailRows.map((row, index) => nextThumbnailLayout(index, layout));
      for (const [index, row] of thumbnailRows.entries()) {
        const settings = row.key === "thumbnail" ? state.thumbnail : state.secondaryThumbnail;
        row.input.checked = settings.enabled;
        row.input.disabled = state.cropSuspended || shouldDisableProfileControl(row.input);
        for (const action of [row.edit, row.reset, row.position, row.size]) {
          action.disabled = state.cropSuspended || !settings.enabled || shouldDisableProfileControl(action);
        }
        row.reset.setAttribute("aria-disabled", String(!settings.crop || state.profileActionInProgress));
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
        row.button.hidden = !settings.enabled || state.streamVisible || state.cropSuspended;
      }
    }

    function renderThumbnail() {
      if (document.hidden || !state.renderingVisible
        || (thumbnailButton.hidden && secondaryThumbnailButton.hidden)) return;
      const layout = measureThumbnailLayout();
      const signature = JSON.stringify(layout);
      if (signature !== renderedThumbnailLayout) {
        renderedThumbnailLayout = signature;
        state.lastThumbnailFrame = -Infinity;
        for (const [index, row] of thumbnailRows.entries()) {
          const box = layout[index];
          if (!box) continue;
          Object.assign(row.button.style, { left: `${box.x}px`, top: `${box.y}px`, right: "auto", bottom: "auto",
            width: `${box.width}px`, height: `${box.height}px` });
        }
        syncThumbnailControls(layout);
      }
      const now = performance.now();
      if (now - state.lastThumbnailFrame < 1000 / 15) return;
      state.lastThumbnailFrame = now;
      for (const [settings, button, canvas, context] of [
        [state.thumbnail, thumbnailButton, thumbnailCanvas, thumbnailContext],
        [state.secondaryThumbnail, secondaryThumbnailButton, secondaryThumbnailCanvas,
          secondaryThumbnailContext]
      ]) {
        if (button.hidden || !context) continue;
        const area = settings.crop ?? { x: 0, y: 0, width: 1, height: 1 };
        const box = layout[settings === state.thumbnail ? 0 : 1];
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

    return {
      getThumbnailLayoutBounds, measureThumbnailLayout, syncThumbnailControls, renderThumbnail
    };
  }

  globalThis.StreamCropCropThumbnails = Object.freeze({ create });
})();
