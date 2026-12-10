const core = globalThis.StreamCropCore;
const language = core.resolveUILanguage(
  chrome.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);
const ui = globalThis.StreamCropUI.create({ t });

const MIN_RETRY_LOADING_MS = 300;
const DISCONNECTED = Object.freeze({ ok: false, reason: "disconnected" });
const PENDING_SITE_ACCESS_KEY = "pendingSiteAccess";
const FOCUSABLE = "button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])";
const EMBEDDED = new URLSearchParams(location.search).get("embedded") === "1";
const PARENT_ORIGIN = location.ancestorOrigins?.[0] ?? null;

const popup = document.querySelector(".popup");
const heading = document.querySelector("#popup-heading");
const context = document.querySelector("#popup-context");
const mark = document.querySelector("#popup-mark");
const statusPanel = document.querySelector(".status");
const title = document.querySelector("#popup-title");
const description = document.querySelector("#popup-description");
const openActions = document.querySelector("#popup-actions");
const openSite = document.querySelector("#open-site");
const reloadPage = document.querySelector("#reload-page");
const retryOpen = document.querySelector("#retry-open");
const siteAccess = document.querySelector("#site-access");
const menuContainer = document.querySelector("#popup-menu");
const siteHint = document.querySelector("#site-hint");
const siteHintText = document.querySelector("#site-hint-text");
const siteHintActions = document.querySelector("#site-hint-actions");
const access = globalThis.StreamCropSiteAccess;

let targetTabId = null;
let port = null;
let commandSequence = 0;
let closing = false;
let viewVersion = 0;
let embeddedMenuFocused = false;
let embeddedReadySent = false;
const pendingCommands = new Map();

document.documentElement.lang = language;
if (EMBEDDED) document.documentElement.dataset.streamCropEmbedded = "true";
document.title = t("Reframe");
heading.textContent = t("Reframe");
openSite.textContent = t("Open Twitch");
openSite.href = globalThis.StreamCropSites.sites[0].homeUrl;
reloadPage.textContent = t("Reload page");
retryOpen.textContent = t("Try again");

const siteAccessButtons = access.optionalSites.map((site) => {
  const button = access.createButton(site, { t, onClick: requestSiteAccess });
  button.hidden = true;
  siteAccess.append(button);
  return button;
});
const siteHintButtons = access.optionalSites.map((site) => {
  const button = access.createButton(site, { t, className: "button tertiary", onClick: requestHintAccess });
  button.hidden = true;
  siteHintActions.append(button);
  return button;
});
let siteHintVersion = 0;
let siteHintActive = false;
let hintRequesting = false;

const menu = globalThis.StreamCropPopupMenu.create({
  container: menuContainer, heading, context, mark, t, ui, send: sendCommand
});

const ERROR_STATES = {
  "outside-site": {
    title: t("Open a stream or video"),
    description: t("Reframe works on Twitch, YouTube and Kick."),
    actions: [openSite]
  },
  "access-denied": {
    title: t("Access not allowed"),
    description: "",
    actions: [openSite]
  },
  "outside-channel": {
    title: t("Open a channel or video"),
    description: t("Reframe works on live streams and videos."),
    actions: []
  },
  "channel-unavailable": {
    title: t("Could not start on this tab"),
    description: t("Reload the page and try again."),
    actions: [reloadPage, retryOpen]
  },
  "no-video": {
    title: t("Could not find the video"),
    description: t("Start the video before opening Reframe."),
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

function postToParent(message) {
  if (!EMBEDDED || window.parent === window || !PARENT_ORIGIN) return;
  try {
    window.parent.postMessage({ ...message, source: core.PLAYER_MENU_CHANNEL }, PARENT_ORIGIN);
  } catch {}
}

function signalEmbeddedSize(type) {
  if (!EMBEDDED || (type === "ready" && embeddedReadySent)) return;
  if (type === "ready") embeddedReadySent = true;
  const rect = popup.getBoundingClientRect();
  const width = Math.ceil(rect.width);
  const height = Math.ceil(Math.max(rect.height, popup.scrollHeight));
  if (width > 0 && height > 0) postToParent({ type, width, height });
}

function closePopup({ restoreFocus = document.hasFocus() } = {}) {
  closing = true;
  if (EMBEDDED) {
    disconnect();
    postToParent({ type: "close", restoreFocus });
    return;
  }
  window.close();
}

function setActionsDisabled(disabled) {
  reloadPage.disabled = disabled;
  retryOpen.disabled = disabled;
  for (const button of siteAccessButtons) button.disabled = disabled;
}

function rememberSiteAccessTab(site) {
  if (targetTabId === null) return Promise.resolve();
  return chrome.storage.session.set({
    [PENDING_SITE_ACCESS_KEY]: { tabId: targetTabId, siteId: site.id, requestedAt: Date.now() }
  }).catch(() => {});
}

function requestSiteAccess(site, button) {
  setActionsDisabled(true);
  const request = access.request(site);
  void rememberSiteAccessTab(site);
  request.then(async (granted) => {
    if (granted) {
      await openExtension({ isRetry: true, returnFocusTo: button, afterSiteAccess: true });
      return;
    }
    await chrome.storage.session.remove(PENDING_SITE_ACCESS_KEY).catch(() => {});
    await setErrorState("access-denied", {
      returnFocusTo: button,
      descriptionText: t("Without access to {site}, Reframe cannot enlarge its videos.", { site: site.brand })
    });
  });
}

async function requestHintAccess(site, button) {
  if (hintRequesting) return;
  hintRequesting = true;
  button.setAttribute("aria-busy", "true");
  button.setAttribute("aria-disabled", "true");
  try {
    await access.request(site);
    await refreshSiteHint();
  } finally {
    hintRequesting = false;
    button.removeAttribute("aria-busy");
    button.removeAttribute("aria-disabled");
  }
}

function hideSiteHint() {
  siteHintVersion += 1;
  siteHintActive = false;
  siteHint.hidden = true;
}

async function refreshSiteHint() {
  if (EMBEDDED || popup.dataset.phase !== "menu") {
    hideSiteHint();
    return;
  }
  siteHintActive = true;
  siteHintVersion += 1;
  const version = siteHintVersion;
  const missingSites = await access.getMissingSites();
  if (version !== siteHintVersion || popup.dataset.phase !== "menu") return;
  const focusedButton = siteHintButtons.includes(document.activeElement) ? document.activeElement : null;
  for (const button of siteHintButtons) {
    button.hidden = !missingSites.some((site) => site.id === button.dataset.site);
  }
  siteHintText.textContent = missingSites.length === 1
    ? t("Reframe also works on {site}.", { site: missingSites[0].brand })
    : t("Reframe also works on YouTube and Kick.");
  siteHint.hidden = missingSites.length === 0;
  if (focusedButton && (focusedButton.hidden || siteHint.hidden)) {
    const next = siteHintButtons.find((other) => !other.hidden && !siteHint.hidden);
    (next ?? [...menuContainer.querySelectorAll(FOCUSABLE)].find((element) => element.checkVisibility()))
      ?.focus({ preventScroll: true });
  }
}

function showStatus(state, titleText, descriptionText) {
  viewVersion += 1;
  hideSiteHint();
  popup.dataset.phase = state;
  popup.setAttribute("aria-busy", String(state === "loading"));
  menuContainer.hidden = true;
  menu.hide();
  embeddedMenuFocused = false;
  statusPanel.hidden = false;
  statusPanel.dataset.state = state;
  title.textContent = titleText;
  description.textContent = descriptionText;
  description.hidden = !descriptionText;
  setActionsDisabled(state === "loading");
}

function resolveErrorKind(tab) {
  const { matchSite, isCandidatePage } = globalThis.StreamCropSites;
  const url = tab?.pendingUrl || tab?.url;
  const site = matchSite(url);
  if (!site) return "outside-site";
  if (!isCandidatePage(site, url)) return "outside-channel";
  return "channel-unavailable";
}

function setLoadingState({ waitingForVideo = false, immediate = false } = {}) {
  const actionsHadFocus = openActions.contains(document.activeElement);
  statusPanel.dataset.immediate = String(immediate || !openActions.hidden);
  openActions.hidden = true;
  showStatus(
    "loading",
    t("Opening Reframe"),
    waitingForVideo ? t("Waiting for the video to load…") : ""
  );
  if (actionsHadFocus) statusPanel.focus({ preventScroll: true });
}

async function setErrorState(kind, { returnFocusTo = null, descriptionText = null } = {}) {
  const copy = ERROR_STATES[kind] ?? ERROR_STATES["channel-unavailable"];
  const offersAccess = kind === "outside-site" || kind === "access-denied";
  const version = viewVersion;
  const missingSites = offersAccess ? await access.getMissingSites() : [];
  if (version !== viewVersion) return;
  for (const action of [openSite, reloadPage, retryOpen]) {
    action.hidden = !copy.actions.includes(action);
  }
  for (const button of siteAccessButtons) {
    button.hidden = !missingSites.some((site) => site.id === button.dataset.site);
  }
  siteAccess.hidden = missingSites.length === 0;
  openActions.hidden = copy.actions.length === 0 && missingSites.length === 0;
  const accessHint = kind === "outside-site" && missingSites.length
    ? ` ${missingSites.length === 1
      ? t("To use it on {site}, allow access to the site once.", { site: missingSites[0].brand })
      : t("To use it on YouTube or Kick, allow access to the site once.")}`
    : "";
  showStatus("error", copy.title, (descriptionText ?? copy.description) + accessHint);
  signalEmbeddedSize("ready");
  const focusTarget = returnFocusTo && !returnFocusTo.hidden && !returnFocusTo.disabled
    ? returnFocusTo
    : statusPanel;
  focusTarget.focus({ preventScroll: true });
}

function showMenu(state) {
  viewVersion += 1;
  popup.dataset.phase = "menu";
  popup.setAttribute("aria-busy", "false");
  statusPanel.hidden = true;
  openActions.hidden = true;
  menuContainer.hidden = false;
  menu.setState(state);
  signalEmbeddedSize("ready");
  focusEmbeddedMenu();
  if (!siteHintActive) void refreshSiteHint();
}

function focusEmbeddedMenu() {
  if (!EMBEDDED || embeddedMenuFocused) return;
  embeddedMenuFocused = true;
  if (menuContainer.contains(document.activeElement)) return;
  const first = [...menuContainer.querySelectorAll(FOCUSABLE)]
    .find((element) => !element.disabled && element.checkVisibility());
  first?.focus({ preventScroll: true });
}

function applyState(state) {
  if (state?.view === "crop" || state?.view === "empty" || state?.view === "choose-profile") {
    showMenu(state);
  } else if (state?.view === "starting") {
    setLoadingState({ waitingForVideo: state.waitingForVideo === true });
  } else if (state?.view === "error") {
    void setErrorState(state.reason === "no-channel" ? "outside-channel" : state.reason);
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
    if (!closing) void setErrorState("channel-unavailable");
  });
}

async function getTargetTab() {
  if (EMBEDDED) {
    const current = await chrome.tabs.getCurrent();
    return current ?? null;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

async function openExtension({ isRetry = false, returnFocusTo = null, afterSiteAccess = false } = {}) {
  const minDelay = isRetry
    ? new Promise((resolve) => setTimeout(resolve, MIN_RETRY_LOADING_MS))
    : Promise.resolve();
  disconnect();
  setLoadingState({ immediate: isRetry });
  let tab = null;
  try {
    tab = await getTargetTab();
    targetTabId = Number.isInteger(tab?.id) ? tab.id : null;
    if (targetTabId !== null) {
      const response = await chrome.runtime.sendMessage({
        type: EMBEDDED ? "open-menu-in-tab" : "open-crop-in-tab",
        tabId: targetTabId,
        afterSiteAccess
      });
      if (response?.ok === true) {
        await minDelay;
        connect(targetTabId);
        return;
      }
    }
  } catch {}
  await minDelay;
  await setErrorState(resolveErrorKind(tab), { returnFocusTo });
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

access.onChange(() => {
  void refreshSiteHint();
});

reloadPage.addEventListener("click", () => {
  void reloadActiveTab();
});

retryOpen.addEventListener("click", () => {
  void openExtension({ isRetry: true, returnFocusTo: retryOpen });
});

if (EMBEDDED) {
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    closePopup({ restoreFocus: true });
  });
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => signalEmbeddedSize("resize")).observe(popup);
  }
  window.addEventListener("load", () => signalEmbeddedSize("resize"));
  window.addEventListener("blur", () => postToParent({ type: "blur" }));
  document.addEventListener("pointerover", () => postToParent({ type: "pointer", inside: true }));
  document.addEventListener("pointerout", (event) => {
    if (!event.relatedTarget) postToParent({ type: "pointer", inside: false });
  });
  signalEmbeddedSize("resize");
}

void openExtension();
