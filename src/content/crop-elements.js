(() => {
  if (globalThis.StreamCropCropElements || !globalThis.StreamCropSession) return;

  const { ROOT_ID } = globalThis.StreamCropCore;
  const { t, resolvedUILanguage, ui } = globalThis.StreamCropSession;
  const { createButton } = ui;

  function createThumbnail() {
    const button = document.createElement("button");
    const canvas = document.createElement("canvas");
    button.type = "button";
    button.id = `${ROOT_ID}_thumbnail_image`;
    button.dataset.streamCropThumbnail = "";
    button.setAttribute("aria-label", t("Thumbnail: watch the full stream"));
    button.title = t("Watch the full stream");
    canvas.setAttribute("aria-hidden", "true");
    button.append(canvas);
    return { button, canvas };
  }

  function create() {
    const root = document.createElement("div");
    const canvas = document.createElement("canvas");
    const controls = document.createElement("div");
    const layoutResultStatus = document.createElement("span");
    const feedbackToast = document.createElement("div");
    const feedbackMessage = document.createElement("span");
    const feedbackAction = document.createElement("button");
    const thumbnail = createThumbnail();
    const suspendedNotice = document.createElement("div");
    const suspendedMessage = document.createElement("p");
    const closeSuspendedCrop = createButton("Close", "close");
    const exitFullWindow = createButton("Back to player", "left");
    root.id = ROOT_ID;
    root.lang = resolvedUILanguage;
    root.tabIndex = -1;
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", t("Reframe"));
    root.dataset.streamCropStreamVisible = "false";
    controls.dataset.streamCropControls = "";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", t("Enlarged region of the video"));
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
    exitFullWindow.dataset.streamCropExitFullWindow = "";
    exitFullWindow.title = t("Back to player");
    suspendedMessage.textContent = t("Waiting for the video to reconnect…");

    feedbackToast.append(feedbackMessage, feedbackAction);
    controls.append(exitFullWindow, feedbackToast, layoutResultStatus);
    suspendedNotice.append(suspendedMessage, closeSuspendedCrop);
    root.append(controls, canvas, thumbnail.button, suspendedNotice);

    return {
      root, canvas, controls, layoutResultStatus, feedbackToast,
      feedbackMessage, feedbackAction, thumbnail, suspendedNotice, closeSuspendedCrop, exitFullWindow
    };
  }

  globalThis.StreamCropCropElements = Object.freeze({ create });
})();
