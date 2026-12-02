const core = globalThis.StreamCropCore;
const language = core.resolveUILanguage(
  chrome.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);
const ui = globalThis.StreamCropUI.create({ t });

const MIN_RETRY_LOADING_MS = 300;
const DISCONNECTED = Object.freeze({ ok: false, reason: "disconnected" });

const popup = document.querySelector(".popup");
const heading = document.querySelector("#popup-heading");
const context = document.querySelector("#popup-context");
const mark = document.querySelector("#popup-mark");
const statusPanel = document.querySelector(".status");
const title = document.querySelector("#popup-title");
const description = document.querySelector("#popup-description");
const openActions = document.querySelector("#popup-actions");
const openTwitch = document.querySelector("#open-twitch");
const reloadPage = document.querySelector("#reload-page");
const retryOpen = document.querySelector("#retry-open");
const menuContainer = document.querySelector("#popup-menu");

let targetTabId = null;
let port = null;
let commandSequence = 0;
let closing = false;
const pendingCommands = new Map();

document.documentElement.lang = language;
document.title = t("Reframe");
heading.textContent = t("Reframe");
openTwitch.textContent = t("Open Twitch");
reloadPage.textContent = t("Reload page");
retryOpen.textContent = t("Try again");

const menu = globalThis.StreamCropPopupMenu.create({
  container: menuContainer, heading, context, mark, t, ui, send: sendCommand
});

const ERROR_STATES = {
  "outside-twitch": {
    title: t("Open a Twitch stream"),
    description: t("Reframe works on live Twitch channels."),
    actions: [openTwitch]
  },
  "outside-channel": {
    title: t("Open a live channel"),
    description: t("Reframe only works on live streams."),
    actions: []
  },
  "channel-unavailable": {
    title: t("Could not start on this tab"),
    description: t("Reload the page and try again."),
    actions: [reloadPage, retryOpen]
  },
  "no-video": {
    title: t("Could not find the video"),
    description: t("Start the Twitch stream before opening Reframe."),
    actions: [retryOpen]
  },
  "storage": {
    title: t("Could not load your profiles"),
    description: t("Reload the page to try loading your saved profiles again."),
    actions: [reloadPage, retryOpen]
  }
};

function sendCommand(command, payload = {}) {
  if (!port) return Promise.resolve(DISCONNECTED);
  commandSequence += 1;
  const id = commandSequence;
  return new Promise((resolve) => {
    pendingCommands.set(id, resolve);
    try {
      port.postMessage({ ...payload, type: "command", id, command });
    } catch {
      pendingCommands.delete(id);
      resolve(DISCONNECTED);
    }
  });
}

function settleCommands() {
  for (const resolve of pendingCommands.values()) resolve(DISCONNECTED);
  pendingCommands.clear();
}

function disconnect() {
  const previousPort = port;
  port = null;
  settleCommands();
  previousPort?.disconnect();
}

function closePopup() {
  closing = true;
  window.close();
}

function setActionsDisabled(disabled) {
  reloadPage.disabled = disabled;
  retryOpen.disabled = disabled;
}

function showStatus(state, titleText, descriptionText) {
  popup.dataset.phase = state;
  popup.setAttribute("aria-busy", String(state === "loading"));
  menuContainer.hidden = true;
  menu.hide();
  statusPanel.hidden = false;
  statusPanel.dataset.state = state;
  title.textContent = titleText;
  description.textContent = descriptionText;
  description.hidden = !descriptionText;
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

function setLoadingState({ waitingForVideo = false, immediate = false } = {}) {
  const actionsHadFocus = openActions.contains(document.activeElement);
  statusPanel.dataset.immediate = String(immediate || !openActions.hidden);
  openActions.hidden = true;
  showStatus(
    "loading",
    t("Opening Reframe"),
    waitingForVideo ? t("Waiting for the Twitch video to load…") : ""
  );
  if (actionsHadFocus) statusPanel.focus({ preventScroll: true });
}

function setErrorState(kind, { returnFocusTo = null } = {}) {
  const copy = ERROR_STATES[kind] ?? ERROR_STATES["channel-unavailable"];
  for (const action of [openTwitch, reloadPage, retryOpen]) {
    action.hidden = !copy.actions.includes(action);
  }
  openActions.hidden = copy.actions.length === 0;
  showStatus("error", copy.title, copy.description);
  const focusTarget = returnFocusTo && !returnFocusTo.hidden && !returnFocusTo.disabled
    ? returnFocusTo
    : statusPanel;
  focusTarget.focus({ preventScroll: true });
}

function showMenu(state) {
  popup.dataset.phase = "menu";
  popup.setAttribute("aria-busy", "false");
  statusPanel.hidden = true;
  openActions.hidden = true;
  menuContainer.hidden = false;
  menu.setState(state);
}

function applyState(state) {
  if (state?.view === "crop" || state?.view === "empty") {
    showMenu(state);
  } else if (state?.view === "starting") {
    setLoadingState({ waitingForVideo: state.waitingForVideo === true });
  } else if (state?.view === "error") {
    setErrorState(state.reason === "no-channel" ? "outside-channel" : state.reason);
  } else {
    closePopup();
  }
}

function connect(tabId) {
  const nextPort = chrome.tabs.connect(tabId, { name: core.MENU_PORT_NAME });
  port = nextPort;
  nextPort.onMessage.addListener((message) => {
    if (port !== nextPort) return;
    if (core.isRuntimeMessage(message, "state")) {
      applyState(message.state);
    } else if (core.isRuntimeMessage(message, "result")) {
      const resolve = pendingCommands.get(message.id);
      pendingCommands.delete(message.id);
      resolve?.(message.result ?? DISCONNECTED);
    } else if (core.isRuntimeMessage(message, "close")) {
      closePopup();
    }
  });
  nextPort.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (port !== nextPort) return;
    port = null;
    settleCommands();
    if (!closing) setErrorState("channel-unavailable");
  });
}

async function openExtension({ isRetry = false, returnFocusTo = null } = {}) {
  const minDelay = isRetry
    ? new Promise((resolve) => setTimeout(resolve, MIN_RETRY_LOADING_MS))
    : Promise.resolve();
  disconnect();
  setLoadingState({ immediate: isRetry });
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
        await minDelay;
        connect(targetTabId);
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
      closePopup();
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
