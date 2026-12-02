(() => {
  if (globalThis.StreamCropFrameEditorElements || !globalThis.StreamCropSession) return;

  const { ROOT_ID } = globalThis.StreamCropCore;
  const { t, resolvedUILanguage, ui } = globalThis.StreamCropSession;
  const { setButtonContent, createButton } = ui;

  function create({ editingThumbnail, thumbnailTarget, cropTitle, thumbnailTitle, activeProfile }) {
    const root = document.createElement("dialog");
    const stage = document.createElement("div");
    const editorHeader = document.createElement("header");
    const editorFooter = document.createElement("footer");
    const previewCanvas = document.createElement("canvas");
    const selectionSurface = document.createElement("div");
    const selection = document.createElement("div");
    const selectionResizeHandles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((direction) => {
      const handle = document.createElement("span");
      handle.dataset.streamCropSelectionResizeHandle = direction;
      handle.setAttribute("aria-hidden", "true");
      return handle;
    });
    const toolbar = document.createElement("div");
    const toolbarHeader = document.createElement("div");
    const selectionActions = document.createElement("div");
    const cancelSelectionButton = createButton("Cancel", "close", { iconOnly: true });
    const reselectSelectionButton = createButton("Redraw", "crop", { kind: "tertiary", iconOnly: true });
    const saveSelectionButton = createButton("Save", "check", { kind: "primary" });
    const previewButton = createButton("Preview frame", "eye", { iconOnly: true });
    const instructions = document.createElement("p");
    const editorTitle = document.createElement("h2");
    const editingProfile = document.createElement("p");
    const resultPreview = document.createElement("figure");
    const resultCaption = document.createElement("figcaption");
    const resultCanvas = document.createElement("canvas");
    const resultViewport = document.createElement("div");
    const historyTools = document.createElement("div");
    const undoButton = document.createElement("button");
    const keyboardHelp = document.createElement("p");
    const editorMessage = document.createElement("p");
    const selectionGeometry = document.createElement("p");
    const suspendedNotice = document.createElement("div");
    const suspendedMessage = document.createElement("p");
    const closeSuspendedSelection = createButton("Close", "close");

    root.id = ROOT_ID;
    root.dataset.streamCropFrameEditor = "";
    if (editingThumbnail) root.dataset.streamCropThumbnailEditor = thumbnailTarget;
    root.dataset.streamCropPreviewing = "false";
    stage.dataset.streamCropEditorStage = "";
    editorHeader.dataset.streamCropEditorHeader = "";
    editorFooter.dataset.streamCropEditorFooter = "";
    root.lang = resolvedUILanguage;
    root.setAttribute("closedby", "none");
    root.setAttribute("aria-label", t(editingThumbnail ? cropTitle : "Edit frame"));
    root.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z Control+Shift+Z Meta+Shift+Z Control+Enter Meta+Enter Escape");
    previewCanvas.dataset.streamCropSelectionPreview = "";
    previewCanvas.setAttribute("aria-hidden", "true");
    selectionSurface.dataset.streamCropSelectionSurface = "";
    selectionSurface.tabIndex = 0;
    selectionSurface.setAttribute("role", "group");
    selectionSurface.setAttribute("aria-label", t("Video selection area"));
    selectionSurface.setAttribute("aria-keyshortcuts", "Enter");
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-label", t(editingThumbnail ? thumbnailTitle : "Crop preview"));
    toolbar.dataset.streamCropSelectionToolbar = "";
    toolbar.id = `${ROOT_ID}_frame_preview`;
    toolbar.inert = true;
    toolbar.setAttribute("aria-hidden", "true");
    toolbarHeader.dataset.streamCropSelectionHeader = "";
    selectionActions.dataset.streamCropSelectionActions = "";
    instructions.dataset.streamCropSelectionHint = "";
    instructions.id = `${ROOT_ID}_selection_instructions`;
    selectionSurface.setAttribute("aria-describedby", instructions.id);
    root.setAttribute("aria-describedby", instructions.id);
    selection.dataset.streamCropSelectionFrame = "";
    selection.tabIndex = 0;
    selection.setAttribute("role", "group");
    selection.setAttribute(
      "aria-label",
      t("Area selected")
    );
    selection.setAttribute(
      "aria-keyshortcuts",
      "ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown"
    );
    suspendedNotice.dataset.streamCropSuspended = "";
    suspendedNotice.hidden = true;
    suspendedNotice.setAttribute("role", "status");
    suspendedNotice.setAttribute("aria-live", "polite");
    suspendedMessage.textContent = t("Waiting for the Twitch video to reconnect…");
    selection.hidden = true;

    cancelSelectionButton.setAttribute("aria-keyshortcuts", "Escape");
    reselectSelectionButton.dataset.streamCropSelectionAction = "new";
    reselectSelectionButton.hidden = true;
    saveSelectionButton.disabled = true;
    saveSelectionButton.setAttribute("aria-keyshortcuts", "Control+Enter Meta+Enter");
    selection.append(...selectionResizeHandles);
    instructions.textContent = t("Drag on the video or press Enter to select an area.");
    instructions.setAttribute("aria-live", "polite");
    editorTitle.textContent = t(editingThumbnail ? cropTitle : "Frame");
    editingProfile.dataset.streamCropEditingProfile = "";
    editingProfile.textContent = activeProfile?.name ?? t("Default");
    editingProfile.title = t("Editing {name}", { name: editingProfile.textContent });
    resultPreview.dataset.streamCropResultPreview = "";
    resultCaption.textContent = t(editingThumbnail ? thumbnailTitle : "Crop preview");
    resultCanvas.dataset.streamCropResultCanvas = "";
    resultCanvas.setAttribute("role", "img");
    resultCanvas.setAttribute("aria-label", t(editingThumbnail ? thumbnailTitle : "Crop preview"));
    resultViewport.dataset.streamCropResultViewport = "";
    resultViewport.append(resultCanvas);
    resultPreview.append(resultCaption, resultViewport);
    historyTools.dataset.streamCropSelectionHistory = "";
    undoButton.type = "button";
    undoButton.dataset.streamCropHistory = "undo";
    undoButton.dataset.streamCropButton = "tertiary";
    undoButton.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z");
    setButtonContent(undoButton, t("Undo"), "undo", { iconOnly: true });
    undoButton.disabled = true;
    historyTools.append(undoButton, reselectSelectionButton);
    keyboardHelp.dataset.streamCropEditorKeyboardHelp = "";
    keyboardHelp.dataset.streamCropVisuallyHidden = "";
    keyboardHelp.id = `${ROOT_ID}_selection_keyboard`;
    keyboardHelp.textContent = [
      t("Draw outside the crop or use Redraw to start over."),
      t("Arrows move 1 px. Shift + arrows resize. Control or Command moves 10 px."),
      t("Press Control or Command + Z to undo, or Control or Command + Shift + Z to redo. Press Control or Command + Enter to save, or Escape to cancel.")
    ].join(" ");
    selection.setAttribute("aria-describedby", `${instructions.id} ${keyboardHelp.id}`);
    selectionGeometry.dataset.streamCropSelectionGeometry = "";
    selectionGeometry.dataset.streamCropVisuallyHidden = "";
    selectionGeometry.style.visibility = "hidden";
    editorMessage.dataset.streamCropEditorMessage = "";
    editorMessage.setAttribute("role", "status");
    editorMessage.setAttribute("aria-live", "polite");
    previewButton.dataset.streamCropPreviewToggle = "";
    previewButton.setAttribute("aria-controls", toolbar.id);
    previewButton.setAttribute("aria-expanded", "false");
    previewButton.disabled = true;
    selectionActions.append(cancelSelectionButton, previewButton, saveSelectionButton);
    toolbarHeader.append(editorTitle, editingProfile);
    editorHeader.append(toolbarHeader, historyTools);
    toolbar.append(resultPreview);
    editorFooter.append(instructions, selectionGeometry, keyboardHelp, editorMessage, selectionActions);
    suspendedNotice.append(suspendedMessage, closeSuspendedSelection);
    root.append(
      editorHeader,
      stage,
      previewCanvas,
      selectionSurface,
      selection,
      toolbar,
      editorFooter,
      suspendedNotice
    );

    return {
      root, stage, editorHeader, editorFooter, previewCanvas, selectionSurface, selection,
      selectionResizeHandles, toolbar, cancelSelectionButton, reselectSelectionButton,
      saveSelectionButton, previewButton, instructions, editorTitle, resultCanvas, resultViewport,
      historyTools, undoButton, editorMessage, selectionGeometry, suspendedNotice,
      closeSuspendedSelection
    };
  }

  globalThis.StreamCropFrameEditorElements = Object.freeze({ create });
})();
