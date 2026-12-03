(() => {
  if (globalThis.StreamCropCropThumbnails || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const { drawCropFrame, getVideoThumbnailLayout } = globalThis.StreamCropVideo;

  function create({ state, elements, video }) {
    const { root, thumbnail: { button, canvas } } = elements;
    const context = canvas.getContext("2d");
    let renderedThumbnailLayout = "";

    function syncThumbnail() {
      button.dataset.streamCropThumbnailCorner = core.normalizeThumbnailCorner(state.thumbnail.corner);
      button.hidden = !state.thumbnail.enabled || state.streamVisible || state.cropSuspended;
    }

    function getThumbnailMenuState() {
      return {
        enabled: state.thumbnail.enabled,
        cropped: Boolean(state.thumbnail.crop),
        corner: core.normalizeThumbnailCorner(state.thumbnail.corner),
        size: core.normalizeThumbnailSize(state.thumbnail.size)
      };
    }

    function renderThumbnail() {
      if (document.hidden || !state.renderingVisible || button.hidden) return;
      const box = getVideoThumbnailLayout(video, state.thumbnail,
        { width: root.clientWidth, height: root.clientHeight });
      if (!box) return;
      const signature = JSON.stringify(box);
      if (signature !== renderedThumbnailLayout) {
        renderedThumbnailLayout = signature;
        Object.assign(button.style, { left: `${box.x}px`, top: `${box.y}px`, right: "auto", bottom: "auto",
          width: `${box.width}px`, height: `${box.height}px` });
      }
      if (!context) return;
      const area = state.thumbnail.crop ?? { x: 0, y: 0, width: 1, height: 1 };
      const pixels = Math.min(window.devicePixelRatio || 1, 1.5);
      const bufferWidth = Math.max(1, Math.round(box.width * pixels));
      const bufferHeight = Math.max(1, Math.round(box.height * pixels));
      if (canvas.width !== bufferWidth) canvas.width = bufferWidth;
      if (canvas.height !== bufferHeight) canvas.height = bufferHeight;
      drawCropFrame(canvas, context, video, area);
    }

    return { syncThumbnail, getThumbnailMenuState, renderThumbnail };
  }

  globalThis.StreamCropCropThumbnails = Object.freeze({ create });
})();
