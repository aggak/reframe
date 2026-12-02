(() => {
  if (globalThis.StreamCropCropElements || !globalThis.StreamCropSession) return;

  const { ROOT_ID } = globalThis.StreamCropCore;
  const { t, resolvedUILanguage, ui } = globalThis.StreamCropSession;
  const { createIcon, createButton, createThumbnailRows } = ui;

  function create() {
    const root = document.createElement("div");
    const canvas = document.createElement("canvas");
    const controls = document.createElement("div");
    const quickActions = document.createElement("div");
    const menuToggle = document.createElement("button");
    const menuToggleLabel = document.createElement("span");
    const controlPanel = document.createElement("div");
    const panelHeader = document.createElement("div");
    const profileRow = document.createElement("div");
    const streamRow = document.createElement("div");
    const status = document.createElement("h2");
    const layoutResultStatus = document.createElement("span");
    const feedbackToast = document.createElement("div");
    const feedbackMessage = document.createElement("span");
    const feedbackAction = document.createElement("button");
    const profileSwitcher = document.createElement("div");
    const streamLabel = document.createElement("span");
    const playPauseStream = document.createElement("button");
    const muteStream = document.createElement("button");
    const volumeLabel = document.createElement("label");
    const volumeLabelText = document.createElement("span");
    const volumeInput = document.createElement("input");
    const volumeValue = document.createElement("output");
    const layoutToggle = createButton("Edit frame", "crop", { kind: "tertiary", iconOnly: true });
    const displaySection = document.createElement("fieldset");
    const displayLegend = document.createElement("legend");
    const expandWindowLabel = document.createElement("label");
    const expandWindowText = document.createElement("span");
    const expandWindowInput = document.createElement("input");
    const expandWindowDescription = document.createElement("span");
    const { group: thumbnailsGroup, rows: thumbnailRows } = createThumbnailRows();
    const [{ button: thumbnailButton }, { button: secondaryThumbnailButton }] = thumbnailRows;
    const close = createButton("Close enlarged view", "close", { kind: "tertiary", iconOnly: true });
    const suspendedNotice = document.createElement("div");
    const suspendedMessage = document.createElement("p");
    const closeSuspendedCrop = createButton("Close", "close");
    root.id = ROOT_ID;
    root.lang = resolvedUILanguage;
    root.tabIndex = -1;
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", t("Reframe"));
    root.dataset.streamCropStreamVisible = "false";
    controls.dataset.streamCropControls = "";
    controls.dataset.streamCropIdle = "false";
    quickActions.dataset.streamCropQuickActions = "";
    controlPanel.id = `${ROOT_ID}_control_panel`;
    controlPanel.dataset.streamCropControlPanel = "";
    controlPanel.setAttribute("role", "region");
    const supportsControlPopover = typeof controlPanel.showPopover === "function";
    if (supportsControlPopover) {
      controlPanel.setAttribute("popover", "manual");
    } else {
      controlPanel.hidden = true;
    }
    menuToggle.type = "button";
    menuToggle.dataset.streamCropMenuToggle = "";
    menuToggle.setAttribute("aria-controls", controlPanel.id);
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggleLabel.dataset.streamCropMenuToggleLabel = "";
    menuToggle.append(createIcon("menu"), menuToggleLabel);
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", t("Enlarged region of the Twitch stream"));
    canvas.tabIndex = -1;
    profileSwitcher.id = `${ROOT_ID}_profile`;
    profileSwitcher.dataset.streamCropProfileSwitcher = "";
    profileSwitcher.setAttribute("role", "radiogroup");
    streamLabel.id = `${ROOT_ID}_stream_controls_label`;
    streamLabel.dataset.streamCropVisuallyHidden = "";
    streamRow.dataset.streamCropStreamControls = "";
    streamRow.setAttribute("role", "group");
    streamRow.setAttribute("aria-labelledby", streamLabel.id);
    volumeInput.id = `${ROOT_ID}_stream_volume`;
    volumeInput.type = "range";
    volumeInput.min = "0";
    volumeInput.max = "1";
    volumeInput.step = "0.05";
    volumeLabel.htmlFor = volumeInput.id;
    volumeValue.setAttribute("for", volumeInput.id);
    expandWindowLabel.dataset.streamCropExpandWindowLabel = "";
    expandWindowInput.type = "checkbox";
    expandWindowInput.id = `${ROOT_ID}_expand_window`;
    expandWindowLabel.htmlFor = expandWindowInput.id;
    expandWindowInput.dataset.streamCropExpandWindow = "";
    expandWindowText.id = `${ROOT_ID}_expand_window_text`;
    expandWindowText.textContent = t("Use the entire window");
    expandWindowInput.setAttribute("aria-labelledby", expandWindowText.id);
    expandWindowLabel.append(expandWindowInput, expandWindowText);
    expandWindowDescription.id = `${ROOT_ID}_expand_window_description`;
    expandWindowDescription.dataset.streamCropDisplayHint = "";
    expandWindowDescription.setAttribute("role", "tooltip");
    expandWindowDescription.textContent = t("The enlarged view fills the page, covering chat.");
    expandWindowInput.setAttribute("aria-describedby", expandWindowDescription.id);
    expandWindowLabel.append(expandWindowDescription);
    displaySection.dataset.streamCropDisplaySettings = "";
    displayLegend.textContent = t("Display");
    feedbackToast.dataset.streamCropVisible = "false";
    feedbackMessage.dataset.streamCropFeedbackMessage = "";
    feedbackMessage.setAttribute("role", "status");
    feedbackMessage.setAttribute("aria-live", "polite");
    feedbackMessage.setAttribute("aria-atomic", "true");
    feedbackAction.type = "button";
    feedbackAction.dataset.streamCropFeedbackAction = "";
    feedbackAction.dataset.streamCropButton = "secondary";
    feedbackAction.hidden = true;
    panelHeader.dataset.streamCropPanelHeader = "";
    profileRow.dataset.streamCropSection = "profile";
    streamRow.dataset.streamCropSection = "stream";
    status.dataset.streamCropStatus = "";
    status.id = `${ROOT_ID}_panel_title`;
    controlPanel.setAttribute("aria-labelledby", status.id);
    layoutResultStatus.dataset.streamCropLayoutResultStatus = "";
    layoutResultStatus.dataset.streamCropVisuallyHidden = "";
    layoutResultStatus.setAttribute("role", "status");
    layoutResultStatus.setAttribute("aria-live", "polite");
    layoutResultStatus.setAttribute("aria-atomic", "true");
    feedbackToast.dataset.streamCropFeedback = "";
    suspendedNotice.dataset.streamCropSuspended = "";
    suspendedNotice.hidden = true;
    suspendedNotice.setAttribute("role", "status");
    suspendedNotice.setAttribute("aria-live", "polite");
    suspendedMessage.textContent = t("Waiting for the Twitch video to reconnect…");
    menuToggleLabel.textContent = t("Menu");
    profileSwitcher.setAttribute("aria-label", t("Profile"));
    streamLabel.textContent = t("Stream");
    playPauseStream.type = "button";
    playPauseStream.dataset.streamCropPlayPause = "";
    playPauseStream.dataset.streamCropButton = "secondary";
    muteStream.type = "button";
    muteStream.dataset.streamCropMute = "";
    muteStream.dataset.streamCropButton = "secondary";
    volumeLabelText.textContent = t("Volume");
    volumeLabelText.dataset.streamCropVisuallyHidden = "";
    volumeLabel.append(volumeLabelText, volumeInput, volumeValue);
    layoutToggle.dataset.streamCropLayoutToggle = "";
    close.dataset.streamCropClose = "";

    panelHeader.append(status, layoutToggle, close);
    profileRow.append(profileSwitcher);
    streamRow.append(streamLabel, playPauseStream, muteStream, volumeLabel);
    displaySection.append(displayLegend, expandWindowLabel, thumbnailsGroup);
    controlPanel.append(
      panelHeader,
      profileRow,
      streamRow,
      displaySection
    );
    quickActions.append(menuToggle);
    controls.append(quickActions, feedbackToast, controlPanel, layoutResultStatus);
    feedbackToast.append(feedbackMessage, feedbackAction);
    suspendedNotice.append(suspendedMessage, closeSuspendedCrop);
    root.append(controls, canvas, thumbnailButton, secondaryThumbnailButton, suspendedNotice);

    return {
      root, canvas, controls, quickActions, menuToggle, menuToggleLabel, controlPanel, panelHeader,
      profileRow, streamRow, status, layoutResultStatus, feedbackToast, feedbackMessage,
      feedbackAction, profileSwitcher, playPauseStream, muteStream, volumeInput, volumeValue,
      layoutToggle, displaySection, expandWindowLabel, expandWindowInput, expandWindowDescription,
      thumbnailRows, close, suspendedNotice, closeSuspendedCrop, supportsControlPopover
    };
  }

  globalThis.StreamCropCropElements = Object.freeze({ create });
})();
