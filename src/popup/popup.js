const core = globalThis.StreamCropCore;
const language = core.resolveUILanguage(
  globalThis.chrome?.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);
const ui = globalThis.StreamCropUI.create({ t });

const MIN_RETRY_LOADING_MS = 300;
const DISCONNECTED = Object.freeze({ ok: false, reason: "disconnected" });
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
const reloadPage = document.querySelector("#reload-page");
const retryOpen = document.querySelector("#retry-open");
const menuContainer = document.querySelector("#popup-menu");
const barMenu = document.querySelector("#bar-menu");
const barMenuList = document.querySelector("#bar-menu-list");
const barMessage = document.querySelector("#bar-message");
const access = globalThis.StreamCropSiteAccess;

let targetTabId = null;
let port = null;
let commandSequence = 0;
let closing = false;
let embeddedMenuFocused = false;
let embeddedReadySent = false;
const pendingCommands = new Map();

document.documentElement.lang = language;
if (EMBEDDED) document.documentElement.dataset.streamCropEmbedded = "true";
document.title = t("Reframe");
heading.textContent = t("Reframe");
reloadPage.textContent = t("Reload page");
retryOpen.textContent = t("Try again");

const menu = globalThis.StreamCropPopupMenu.create({
  container: menuContainer, heading, context, mark, t, ui, send: sendCommand,
  onRender: () => signalEmbeddedSize("resize"),
  onClose: closePopup
});

const BAR_SITE_LOGOS = Object.freeze({
  twitch: "twitchLogo",
  youtube: "youtubeLogo",
  kick: "kickLogo"
});
const barSwitchRows = [];
let pendingBarRow = null;

function createBarSiteLogo(site) {
  const identity = document.createElement("span");
  identity.className = "bar-site-identity";
  const logo = document.createElement("span");
  logo.className = "bar-site-logo";
  logo.setAttribute("aria-hidden", "true");
  logo.append(globalThis.StreamCropUI.createIcon(BAR_SITE_LOGOS[site.id] ?? "crop"));
  const name = document.createElement("span");
  name.className = "bar-site-name";
  name.textContent = site.brand;
  name.setAttribute("translate", "no");
  identity.append(logo, name);
  return identity;
}

function enabledBarButtonAfter(row) {
  let candidate = row.nextElementSibling;
  while (candidate && !candidate.matches("button:enabled")) candidate = candidate.nextElementSibling;
  return candidate;
}

function focusAnotherBarSite(row) {
  (enabledBarButtonAfter(row) ?? heading).focus({ preventScroll: true });
}

function showBarSiteBlocked(entry) {
  let row = entry.row;
  if (row.tagName !== "BUTTON") {
    const button = document.createElement("button");
    button.className = "bar-site-row";
    button.type = "button";
    button.dataset.site = entry.site.id;
    button.append(...row.childNodes);
    row.replaceWith(button);
    button.addEventListener("click", () => { void requestBarSite(entry); });
    entry.row = button;
    row = button;
  }
  row.disabled = false;
  row.setAttribute("role", "switch");
  row.setAttribute("aria-checked", "false");
  row.setAttribute("aria-label", t("Reframe on {site}", { site: entry.site.brand }));
  delete row.dataset.active;
  row.querySelector(".bar-switch").hidden = false;
  row.querySelector(".bar-site-status").hidden = true;
}

function showBarSiteGranted(entry) {
  const current = entry.row;
  const focused = document.activeElement === current;
  let info = current;
  if (current.tagName === "BUTTON") {
    info = document.createElement("div");
    info.className = "bar-site-row";
    info.dataset.site = entry.site.id;
    info.append(...current.childNodes);
    current.replaceWith(info);
    entry.row = info;
  }
  info.dataset.active = "true";
  info.querySelector(".bar-switch").hidden = true;
  info.querySelector(".bar-site-status").hidden = false;
  if (focused) focusAnotherBarSite(info);
}

function updateBarSite(entry, granted) {
  if (granted === false) {
    showBarSiteBlocked(entry);
    return;
  }
  if (granted === true) {
    showBarSiteGranted(entry);
    return;
  }
  const row = entry.row;
  const focused = document.activeElement === row;
  if (row.tagName === "BUTTON") row.disabled = true;
  if (focused && row.matches(":disabled")) focusAnotherBarSite(row);
}

function barCheckUnresolved() {
  return barSwitchRows.some((entry) => entry.access === null);
}

async function refreshBarSites() {
  await Promise.all(barSwitchRows.map(async (entry) => {
    if (entry.row === pendingBarRow) return;
    const version = ++entry.version;
    const granted = await access.hasAccess(entry.site);
    if (version !== entry.version) return;
    entry.access = granted;
    updateBarSite(entry, granted);
  }));
  if (barCheckUnresolved()) barMessage.textContent = t("Could not check access");
  else if (barMessage.textContent === t("Could not check access")) barMessage.textContent = "";
}

async function requestBarSite(entry) {
  const { site } = entry;
  const row = entry.row;
  if (row.tagName !== "BUTTON" || row.disabled || pendingBarRow) return;
  entry.version++;
  pendingBarRow = row;
  row.setAttribute("aria-disabled", "true");
  row.setAttribute("aria-busy", "true");
  const granted = await access.request(site);
  pendingBarRow = null;
  if (entry.row === row) {
    row.removeAttribute("aria-disabled");
    row.removeAttribute("aria-busy");
  }
  entry.access = granted === true;
  updateBarSite(entry, granted === true);
  if (barCheckUnresolved()) return;
  barMessage.textContent = granted === true
    ? ""
    : t("Without access to {site}, Reframe cannot enlarge its videos.", { site: site.brand });
}

function buildBarMenu() {
  if (EMBEDDED) return;
  for (const site of globalThis.StreamCropSites.sites) {
    const optional = Boolean(site.optionalOrigins);
    const row = document.createElement(optional ? "button" : "div");
    row.className = "bar-site-row";
    row.dataset.site = site.id;
    row.append(createBarSiteLogo(site));
    const status = document.createElement("span");
    status.className = "bar-site-status";
    status.textContent = t("Enabled");
    if (optional) {
      row.type = "button";
      row.disabled = true;
      row.setAttribute("role", "switch");
      row.setAttribute("aria-checked", "false");
      row.setAttribute("aria-label", t("Reframe on {site}", { site: site.brand }));
      const track = document.createElement("span");
      track.className = "bar-switch";
      track.setAttribute("aria-hidden", "true");
      status.hidden = true;
      row.append(track, status);
      const entry = { site, row, version: 0 };
      row.addEventListener("click", () => { void requestBarSite(entry); });
      barSwitchRows.push(entry);
    } else {
      row.dataset.active = "true";
      row.append(status);
    }
    barMenuList.append(row);
  }
}

function showBarMenu() {
  heading.tabIndex = -1;
  popup.dataset.phase = "bar";
  popup.setAttribute("aria-busy", "false");
  statusPanel.hidden = true;
  openActions.hidden = true;
  menuContainer.hidden = true;
  barMenu.hidden = false;
  if (globalThis.chrome?.permissions) void refreshBarSites();
}

buildBarMenu();

const ERROR_STATES = {
  "outside-site": {
    title: t("Open a stream or video"),
    description: "",
    actions: []
  },
  "access-denied": {
    title: t("Access not allowed"),
    description: "",
    actions: []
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
  if (!EMBEDDED || closing || (type === "ready" && embeddedReadySent)) return;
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
}

function firstMenuControl() {
  return [...menuContainer.querySelectorAll(FOCUSABLE)]
    .find((element) => !element.disabled && element.checkVisibility());
}

function showStatus(state, titleText, descriptionText) {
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

async function resolveErrorKind(tab) {
  const { matchSite, isCandidatePage } = globalThis.StreamCropSites;
  const url = tab?.pendingUrl || tab?.url;
  const site = matchSite(url);
  if (!site) return { kind: "outside-site" };
  if (access.optionalSites.includes(site) && await access.hasAccess(site) !== true) {
    return { kind: "access-denied" };
  }
  if (!isCandidatePage(site, url)) return { kind: "outside-channel" };
  return { kind: "channel-unavailable" };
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
  for (const action of [reloadPage, retryOpen]) {
    action.hidden = !copy.actions.includes(action);
  }
  openActions.hidden = copy.actions.length === 0;
  showStatus("error", copy.title, descriptionText ?? copy.description);
  signalEmbeddedSize("ready");
  const focusTarget = returnFocusTo?.checkVisibility() && !returnFocusTo.disabled
    ? returnFocusTo
    : statusPanel;
  focusTarget.focus({ preventScroll: true });
}

function showMenu(state) {
  if (closing) return;
  popup.dataset.phase = "menu";
  popup.setAttribute("aria-busy", "false");
  statusPanel.hidden = true;
  openActions.hidden = true;
  menuContainer.hidden = false;
  menu.setState(state);
  signalEmbeddedSize("ready");
  focusEmbeddedMenu();
}

function focusEmbeddedMenu() {
  if (!EMBEDDED || embeddedMenuFocused) return;
  embeddedMenuFocused = true;
  if (menuContainer.contains(document.activeElement)) return;
  firstMenuControl()?.focus({ preventScroll: true });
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

async function openExtension({ isRetry = false, returnFocusTo = null } = {}) {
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
        type: "open-menu-in-tab",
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
  const { kind } = await resolveErrorKind(tab);
  await setErrorState(kind, { returnFocusTo });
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

if (!EMBEDDED && globalThis.chrome) {
  try {
    access.onChange(() => { void refreshBarSites(); });
  } catch {}
}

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

if (EMBEDDED) {
  void openExtension();
} else {
  showBarMenu();
}
