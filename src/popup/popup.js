const core = globalThis.StreamCropCore;
const language = core.resolveUILanguage(
  chrome.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);
const ui = globalThis.StreamCropUI.create({ t });

const MIN_RETRY_LOADING_MS = 300;
const DISCONNECTED = Object.freeze({ ok: false, reason: "disconnected" });
const { SITE_HINT_DISMISSED_KEY } = core;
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
const openSites = document.querySelector("#open-sites");
const reloadPage = document.querySelector("#reload-page");
const retryOpen = document.querySelector("#retry-open");
const siteAccess = document.querySelector("#site-access");
const menuContainer = document.querySelector("#popup-menu");
const siteHint = document.querySelector("#site-hint");
const siteHintText = document.querySelector("#site-hint-text");
const siteHintToggle = siteHint.querySelector("summary");
const dismissSiteHint = document.querySelector("#dismiss-site-hint");
const siteHintFeedback = document.querySelector("#site-hint-feedback");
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
dismissSiteHint.textContent = t("Don't show again");
document.querySelector("#site-hint-note").textContent = t("You can still allow sites in the extension settings.");

const siteLinks = globalThis.StreamCropSites.sites.map((site) => {
  const link = document.createElement("a");
  link.className = "button site-row";
  link.dataset.site = site.id;
  link.href = site.homeUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.ariaLabel = site.id === "twitch" ? t("Open Twitch") : t("Open {site}", { site: site.brand });
  setSiteRowText(link, site, t("Open"));
  openSites.append(link);
  return { site, link };
});
reloadPage.textContent = t("Reload page");
retryOpen.textContent = t("Try again");

const siteAccessRows = access.optionalSites.map((site) => {
  const row = document.createElement("li");
  const button = access.createButton(site, { t, className: "button site-row", onClick: requestSiteAccess });
  button.ariaLabel = button.textContent;
  setSiteRowText(button, site, t("Allow"));
  row.append(button);
  siteAccess.append(row);
  const primaryButton = access.createButton(site, { t, className: "button primary", onClick: requestSiteAccess });
  primaryButton.hidden = true;
  openActions.append(primaryButton);
  return { site, row, button, primaryButton };
});
let siteOfferVersion = 0;
let requestingSiteAccess = false;

function setSiteRowText(element, site, action) {
  const name = document.createElement("span");
  name.textContent = site.brand;
  const verb = document.createElement("span");
  verb.className = "site-row-action";
  verb.textContent = action;
  element.replaceChildren(name, verb);
}

const menu = globalThis.StreamCropPopupMenu.create({
  container: menuContainer, heading, context, mark, t, ui, send: sendCommand,
  onRender: () => signalEmbeddedSize("resize"),
  onClose: closePopup
});

const ERROR_STATES = {
  "outside-site": {
    title: t("Open a stream or video"),
    description: "",
    actions: [openSites]
  },
  "access-denied": {
    title: t("Access not allowed"),
    description: "",
    actions: [openSites]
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

function rememberSiteAccessTab(site) {
  if (targetTabId === null) return Promise.resolve();
  return chrome.storage.session.set({
    [PENDING_SITE_ACCESS_KEY]: { tabId: targetTabId, siteId: site.id, requestedAt: Date.now() }
  }).catch(() => {});
}

async function requestSiteAccess(site, button) {
  if (requestingSiteAccess || dismissSiteHint.hasAttribute("aria-busy")) return;
  const inMenu = popup.dataset.phase === "menu";
  requestingSiteAccess = true;
  button.setAttribute("aria-busy", "true");
  siteHintFeedback.textContent = "";
  for (const entry of siteAccessRows) entry.button.setAttribute("aria-disabled", "true");
  dismissSiteHint.setAttribute("aria-disabled", "true");
  try {
    const request = access.request(site);
    if (!inMenu) void rememberSiteAccessTab(site);
    const granted = await request;
    const refusal = t("Without access to {site}, Reframe cannot enlarge its videos.", { site: site.brand });
    if (inMenu) {
      siteHintFeedback.textContent = granted ? "" : refusal;
      await refreshSiteOffer();
    } else if (granted) {
      await openExtension({ isRetry: true, returnFocusTo: button, afterSiteAccess: true });
    } else {
      await chrome.storage.session.remove(PENDING_SITE_ACCESS_KEY).catch(() => {});
      await setErrorState("access-denied", {
        returnFocusTo: button,
        descriptionText: refusal,
        accessSite: siteAccessRows.some((entry) => entry.primaryButton === button) ? site : null
      });
    }
  } finally {
    requestingSiteAccess = false;
    button.removeAttribute("aria-busy");
    for (const entry of siteAccessRows) entry.button.removeAttribute("aria-disabled");
    dismissSiteHint.removeAttribute("aria-disabled");
  }
}

async function getSiteOffer() {
  const [allowedSites, preferences] = await Promise.all([
    Promise.all(siteLinks.map(({ site }) => access.hasAccess(site))),
    chrome.storage.local.get(SITE_HINT_DISMISSED_KEY).catch(() => ({}))
  ]);
  return { allowedSites, dismissed: preferences[SITE_HINT_DISMISSED_KEY] === true };
}

function siteFocusFallback() {
  if (popup.dataset.phase !== "menu") return openSites.querySelector("a:not([hidden])") ?? statusPanel;
  return [...menuContainer.querySelectorAll(FOCUSABLE)]
    .find((element) => !element.disabled && element.checkVisibility());
}

function renderSiteOffer({ allowedSites, dismissed }) {
  const focused = document.activeElement;
  const focusedLink = openSites.contains(focused);
  const focusedHint = siteHint.contains(focused);
  const missingSites = siteLinks.filter((_, index) => allowedSites[index] === false).map(({ site }) => site);
  const multipleLinks = allowedSites.filter((allowed) => allowed === true).length > 1;
  openSites.classList.toggle("site-list", multipleLinks);
  siteLinks.forEach(({ site, link }, index) => {
    link.hidden = allowedSites[index] !== true;
    const primary = !link.hidden && !multipleLinks;
    if (link.classList.contains("primary") === primary) return;
    link.classList.toggle("primary", primary);
    link.classList.toggle("site-row", !primary);
    if (primary) link.textContent = link.ariaLabel;
    else setSiteRowText(link, site, t("Open"));
  });
  for (const { site, row } of siteAccessRows) row.hidden = !missingSites.includes(site);
  siteHintText.textContent = t("Allow more sites ({count})", { count: missingSites.length });
  siteHint.hidden = dismissed || missingSites.length === 0;
  if (siteHint.hidden) siteHint.open = false;

  if (focusedHint && (siteHint.hidden || !focused.checkVisibility())) {
    const next = !siteHint.hidden && siteHint.open
      ? siteAccessRows.find(({ row }) => !row.hidden)?.button
      : null;
    (next ?? siteFocusFallback())?.focus({ preventScroll: true });
  } else if (focusedLink && focused.hidden) {
    siteFocusFallback()?.focus({ preventScroll: true });
  }
}

async function refreshSiteOffer() {
  const inMenu = popup.dataset.phase === "menu";
  if (inMenu ? EMBEDDED : popup.dataset.phase !== "error" || openSites.hidden) return;
  const version = ++siteOfferVersion;
  const view = viewVersion;
  const offer = await getSiteOffer();
  if (version === siteOfferVersion && view === viewVersion) renderSiteOffer(offer);
}

async function dismissOffer() {
  if (requestingSiteAccess || dismissSiteHint.hasAttribute("aria-busy")) return;
  dismissSiteHint.setAttribute("aria-busy", "true");
  dismissSiteHint.setAttribute("aria-disabled", "true");
  try {
    await chrome.storage.local.set({ [SITE_HINT_DISMISSED_KEY]: true });
    if (!siteHint.hidden) await refreshSiteOffer();
  } catch {
    siteHintFeedback.textContent = t("Could not save your preference.");
  } finally {
    dismissSiteHint.removeAttribute("aria-busy");
    dismissSiteHint.removeAttribute("aria-disabled");
  }
}

function showStatus(state, titleText, descriptionText) {
  viewVersion += 1;
  siteHint.hidden = true;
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
  if (access.optionalSites.includes(site) && await access.hasAccess(site) === false) {
    return { kind: "site-access-required", accessSite: site };
  }
  if (!isCandidatePage(site, url)) return { kind: "outside-channel" };
  return { kind: "channel-unavailable" };
}

function setLoadingState({ waitingForVideo = false, immediate = false } = {}) {
  const actionsHadFocus = [openActions, siteHint].some((element) => element.contains(document.activeElement));
  statusPanel.dataset.immediate = String(immediate || !openActions.hidden);
  openActions.hidden = true;
  showStatus(
    "loading",
    t("Opening Reframe"),
    waitingForVideo ? t("Waiting for the video to load…") : ""
  );
  if (actionsHadFocus) statusPanel.focus({ preventScroll: true });
}

async function setErrorState(kind, { returnFocusTo = null, descriptionText = null, accessSite = null } = {}) {
  const primaryButton = siteAccessRows.find(({ site }) => site === accessSite)?.primaryButton;
  const copy = primaryButton ? {
    title: kind === "access-denied"
      ? t("Access not allowed")
      : t("This site is not allowed yet"),
    description: t("Chrome will ask for your permission only once."),
    actions: [primaryButton]
  } : ERROR_STATES[kind] ?? ERROR_STATES["channel-unavailable"];
  const offersAccess = copy.actions.includes(openSites);
  const version = viewVersion;
  const offer = offersAccess ? await getSiteOffer() : null;
  if (version !== viewVersion) return;
  for (const action of [openSites, reloadPage, retryOpen, ...siteAccessRows.map((entry) => entry.primaryButton)]) {
    action.hidden = !copy.actions.includes(action);
  }
  openActions.hidden = copy.actions.length === 0;
  showStatus("error", copy.title, descriptionText ?? copy.description);
  if (offer) renderSiteOffer(offer);
  signalEmbeddedSize("ready");
  const focusTarget = returnFocusTo?.checkVisibility() && !returnFocusTo.disabled
    ? returnFocusTo
    : returnFocusTo && !siteHint.hidden ? siteHintToggle : statusPanel;
  focusTarget.focus({ preventScroll: true });
}

function showMenu(state) {
  if (closing) return;
  const enteringMenu = popup.dataset.phase !== "menu";
  if (enteringMenu) {
    siteHint.open = false;
    siteHintFeedback.textContent = "";
    viewVersion += 1;
  }
  popup.dataset.phase = "menu";
  popup.setAttribute("aria-busy", "false");
  statusPanel.hidden = true;
  openActions.hidden = true;
  menuContainer.hidden = false;
  menu.setState(state);
  signalEmbeddedSize("ready");
  focusEmbeddedMenu();
  if (enteringMenu) void refreshSiteOffer();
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
  const { kind, accessSite } = await resolveErrorKind(tab);
  await setErrorState(kind, { returnFocusTo, accessSite });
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
  void refreshSiteOffer();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && SITE_HINT_DISMISSED_KEY in changes) void refreshSiteOffer();
});
dismissSiteHint.addEventListener("click", () => {
  void dismissOffer();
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
