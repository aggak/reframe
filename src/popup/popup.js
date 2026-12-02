const core = globalThis.StreamCropCore;
const language = core.resolveUILanguage(
  chrome.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);

const MIN_RETRY_LOADING_MS = 300;

const popup = document.querySelector(".popup");
const statusPanel = document.querySelector(".status");
const title = document.querySelector("#popup-title");
const description = document.querySelector("#popup-description");
const openActions = document.querySelector("#popup-actions");
const openTwitch = document.querySelector("#open-twitch");
const reloadPage = document.querySelector("#reload-page");
const retryOpen = document.querySelector("#retry-open");

let targetTabId = null;

document.documentElement.lang = language;
document.title = t("Reframe");
document.querySelector("#extension-name").textContent = t("Reframe");
openTwitch.textContent = t("Open Twitch");
reloadPage.textContent = t("Reload page");
retryOpen.textContent = t("Try again");

const ERROR_STATES = {
  "outside-twitch": {
    title: t("Open a Twitch stream"),
    description: t("Reframe works on live Twitch channels.")
  },
  "outside-channel": {
    title: t("Open a live channel"),
    description: t("Reframe only works on live streams.")
  },
  "channel-unavailable": {
    title: t("Could not start on this tab"),
    description: t("Reload the page and try again.")
  }
};

function setActionsDisabled(disabled) {
  reloadPage.disabled = disabled;
  retryOpen.disabled = disabled;
}

function setStatusState(state, titleText, descriptionText) {
  popup.setAttribute("aria-busy", String(state === "loading"));
  statusPanel.hidden = false;
  statusPanel.dataset.state = state;
  title.textContent = titleText;
  description.textContent = descriptionText;
  setActionsDisabled(state === "loading");
}

function getTwitchPathname(rawUrl) {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && url.hostname === "www.twitch.tv"
      ? url.pathname
      : null;
  } catch {
    return null;
  }
}

function resolveErrorKind(tab) {
  const pathname = getTwitchPathname(tab?.pendingUrl || tab?.url);
  if (pathname === null) return "outside-twitch";
  if (!core.getChannelProfileKey(pathname)) return "outside-channel";
  return "channel-unavailable";
}

function setLoadingState() {
  const actionsHadFocus = openActions.contains(document.activeElement);
  if (!openActions.hidden) {
    statusPanel.style.minBlockSize = `${statusPanel.getBoundingClientRect().height}px`;
  }
  setStatusState(
    "loading",
    t("Opening Reframe"),
    t("Opening the menu over the video.")
  );
  if (actionsHadFocus) statusPanel.focus({ preventScroll: true });
}

function setErrorState(kind, { returnFocusTo = null } = {}) {
  const copy = ERROR_STATES[kind];
  statusPanel.style.minBlockSize = "";
  openTwitch.hidden = kind !== "outside-twitch";
  reloadPage.hidden = kind !== "channel-unavailable";
  retryOpen.hidden = kind !== "channel-unavailable";
  openActions.hidden = kind === "outside-channel";
  setStatusState("error", copy.title, copy.description);
  const focusTarget = returnFocusTo && !returnFocusTo.hidden && !returnFocusTo.disabled
    ? returnFocusTo
    : statusPanel;
  focusTarget.focus({ preventScroll: true });
}

async function openExtension({ isRetry = false, returnFocusTo = null } = {}) {
  const minDelay = isRetry
    ? new Promise((resolve) => setTimeout(resolve, MIN_RETRY_LOADING_MS))
    : Promise.resolve();
  setLoadingState();
  let tab = null;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = Number.isInteger(tab?.id) ? tab.id : null;
    if (targetTabId !== null) {
      const response = await chrome.runtime.sendMessage({
        type: "open-crop-in-tab",
        tabId: targetTabId
      });
      if (response?.ok === true) {
        window.close();
        return;
      }
    }
  } catch {}
  await minDelay;
  setErrorState(resolveErrorKind(tab), { returnFocusTo });
}

async function reloadActiveTab() {
  const actionsHadFocus = openActions.contains(document.activeElement);
  setActionsDisabled(true);
  if (actionsHadFocus) statusPanel.focus({ preventScroll: true });
  if (targetTabId !== null) {
    try {
      await chrome.tabs.reload(targetTabId);
      window.close();
      return;
    } catch {}
  }
  void openExtension({ isRetry: true, returnFocusTo: reloadPage });
}

reloadPage.addEventListener("click", () => {
  void reloadActiveTab();
});

retryOpen.addEventListener("click", () => {
  void openExtension({ isRetry: true, returnFocusTo: retryOpen });
});

void openExtension();
