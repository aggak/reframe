(() => {
  if (globalThis.StreamCropCropElements || !globalThis.StreamCropSession) return;

  const { ROOT_ID } = globalThis.StreamCropCore;
  const { t, resolvedUILanguage, ui } = globalThis.StreamCropSession;
  const { createIcon, createButton } = ui;

  const THUMBNAILS = Object.freeze([
    { key: "thumbnail", marker: "A", name: "Thumbnail A", prefix: "streamCropThumbnail" },
    { key: "secondaryThumbnail", marker: "B", name: "Thumbnail B", prefix: "streamCropSecondaryThumbnail" }
  ]);

  function createThumbnail({ key, marker, name, prefix }) {
    const button = document.createElement("button");
    const canvas = document.createElement("canvas");
    const markerElement = document.createElement("span");
    button.type = "button";
    button.id = `${ROOT_ID}_${key}_image`;
    button.dataset[prefix] = "";
    button.setAttribute("aria-label", t("{thumbnail}: watch the full stream", { thumbnail: t(name) }));
    button.title = t("Watch the full stream");
    canvas.setAttribute("aria-hidden", "true");
    markerElement.dataset.streamCropThumbnailMarker = "";
    markerElement.textContent = marker;
    markerElement.setAttribute("aria-hidden", "true");
    button.append(canvas, markerElement);
    return { key, button, canvas };
  }

  function create() {
    const root = document.createElement("div");
    const canvas = document.createElement("canvas");
    const controls = document.createElement("div");
    const quickActions = document.createElement("div");
    const menuToggle = document.createElement("button");
    const menuToggleLabel = document.createElement("span");
    const layoutResultStatus = document.createElement("span");
    const feedbackToast = document.createElement("div");
    const feedbackMessage = document.createElement("span");
    const feedbackAction = document.createElement("button");
    const thumbnails = THUMBNAILS.map(createThumbnail);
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
    menuToggle.type = "button";
    menuToggle.dataset.streamCropMenuToggle = "";
    menuToggle.setAttribute("aria-haspopup", "dialog");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggleLabel.dataset.streamCropMenuToggleLabel = "";
    menuToggleLabel.textContent = t("Menu");
    menuToggle.append(createIcon("menu"), menuToggleLabel);
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", t("Enlarged region of the Twitch stream"));
    canvas.tabIndex = -1;
    feedbackToast.dataset.streamCropFeedback = "";
    feedbackToast.dataset.streamCropVisible = "false";
    feedbackMessage.dataset.streamCropFeedbackMessage = "";
    feedbackMessage.setAttribute("role", "status");
    feedbackMessage.setAttribute("aria-live", "polite");
    feedbackMessage.setAttribute("aria-atomic", "true");
    feedbackAction.type = "button";
    feedbackAction.dataset.streamCropFeedbackAction = "";
    feedbackAction.dataset.streamCropButton = "secondary";
    feedbackAction.hidden = true;
    layoutResultStatus.dataset.streamCropLayoutResultStatus = "";
    layoutResultStatus.dataset.streamCropVisuallyHidden = "";
    layoutResultStatus.setAttribute("role", "status");
    layoutResultStatus.setAttribute("aria-live", "polite");
    layoutResultStatus.setAttribute("aria-atomic", "true");
    suspendedNotice.dataset.streamCropSuspended = "";
    suspendedNotice.hidden = true;
    suspendedNotice.setAttribute("role", "status");
    suspendedNotice.setAttribute("aria-live", "polite");
    suspendedMessage.textContent = t("Waiting for the Twitch video to reconnect…");

    quickActions.append(menuToggle);
    feedbackToast.append(feedbackMessage, feedbackAction);
    controls.append(quickActions, feedbackToast, layoutResultStatus);
    suspendedNotice.append(suspendedMessage, closeSuspendedCrop);
    root.append(controls, canvas, ...thumbnails.map(({ button }) => button), suspendedNotice);

    return {
      root, canvas, controls, quickActions, menuToggle, layoutResultStatus, feedbackToast,
      feedbackMessage, feedbackAction, thumbnails, suspendedNotice, closeSuspendedCrop
    };
  }

  globalThis.StreamCropCropElements = Object.freeze({ create });
})();
