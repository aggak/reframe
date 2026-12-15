importScripts("core.js", "site-adapters.js");

const {
  PROFILE_KEY_PREFIX,
  LEGACY_KEY_PREFIX,
  LEGACY_PROFILE_KEY_PREFIX,
  RETIRED_CHANNEL_POINTS_KEY_PREFIX,
  isRuntimeMessage
} = globalThis.StreamCropCore;
const { sites, matchSite, isCandidatePage } = globalThis.StreamCropSites;
const CONTENT_SCRIPT = chrome.runtime.getManifest().content_scripts[0];
const SITE_SCRIPT_ID_PREFIX = "reframe-site-";
const OPTIONAL_SITES = sites.filter((site) => site.optionalOrigins);
const injections = new Map();
let siteScriptsSync = Promise.resolve();
let siteAccessQueue = Promise.resolve();
let siteAccessOpening = Promise.resolve();
const PENDING_SITE_ACCESS_KEY = "pendingSiteAccess";
const SITE_ACCESS_WAIT_MS = 5 * 60 * 1000;
const WELCOME_URL = chrome.runtime.getURL("src/welcome/welcome.html");
const POPUP_PATH = new URL(chrome.runtime.getURL("src/popup/popup.html")).pathname;
const RETIRED_STORAGE_KEYS = new Set([
  "__stream_crop_view_hint_seen",
  "__stream_crop_onboarding_complete"
]);
const PROFILE_SHORTCUT_COMMANDS = Object.freeze({
  "activate-profile-1": 1,
  "activate-profile-2": 2,
  "activate-profile-3": 3
});

function openWelcomeOnInstall({ reason } = {}) {
  if (reason !== chrome.runtime.OnInstalledReason.INSTALL) return Promise.resolve(false);
  return chrome.tabs.create({ url: WELCOME_URL }).then(() => true, (error) => {
    console.error("Extension: could not open the welcome page.", error);
    return false;
  });
}

chrome.runtime.onInstalled.addListener((details) => {
  void openWelcomeOnInstall(details);
});

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const stored = await chrome.storage.local.get(null);
    const removedKeys = Object.keys(stored).filter((key) => (
      key.startsWith(LEGACY_KEY_PREFIX)
      || key.startsWith(RETIRED_CHANNEL_POINTS_KEY_PREFIX)
      || RETIRED_STORAGE_KEYS.has(key)
    ));
    if (!removedKeys.length) return;
    const carried = {};
    for (const key of removedKeys) {
      if (!key.startsWith(LEGACY_PROFILE_KEY_PREFIX)) continue;
      const renamed = `${PROFILE_KEY_PREFIX}${key.slice(LEGACY_PROFILE_KEY_PREFIX.length)}`;
      if (!Object.hasOwn(stored, renamed)) carried[renamed] = stored[key];
    }
    if (Object.keys(carried).length) await chrome.storage.local.set(carried);
    await chrome.storage.local.remove(removedKeys);
  } catch (error) {
    console.error("Extension: could not move data out of the legacy keys.", error);
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (!Object.hasOwn(PROFILE_SHORTCUT_COMMANDS, command)) return;
  const shortcutSlot = PROFILE_SHORTCUT_COMMANDS[command];
  if (!shortcutSlot || !Number.isInteger(tab?.id)) return;
  void sendCropMessageToTab(tab.id, {
    type: "activate-profile-shortcut",
    shortcutSlot
  });
});

function hasSiteAccess(site) {
  if (!site?.optionalOrigins) return Promise.resolve(Boolean(site));
  return chrome.permissions.contains({ origins: [...site.optionalOrigins] });
}

function getSiteScript(site) {
  return {
    id: `${SITE_SCRIPT_ID_PREFIX}${site.id}`,
    matches: [...site.optionalOrigins],
    css: CONTENT_SCRIPT.css,
    js: CONTENT_SCRIPT.js,
    runAt: CONTENT_SCRIPT.run_at,
    persistAcrossSessions: true
  };
}

function sameList(first = [], second = []) {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

async function syncSiteScripts() {
  const registered = await chrome.scripting.getRegisteredContentScripts();
  const registeredById = new Map(registered.map((script) => [script.id, script]));
  const wantedIds = new Set();
  for (const site of OPTIONAL_SITES) {
    if (!await hasSiteAccess(site)) continue;
    const script = getSiteScript(site);
    wantedIds.add(script.id);
    const current = registeredById.get(script.id);
    if (!current) {
      await chrome.scripting.registerContentScripts([script]);
    } else if (!sameList(current.js, script.js) || !sameList(current.css, script.css)
      || !sameList(current.matches, script.matches) || current.runAt !== script.runAt) {
      await chrome.scripting.updateContentScripts([script]);
    }
  }
  const staleIds = registered
    .map(({ id }) => id)
    .filter((id) => id.startsWith(SITE_SCRIPT_ID_PREFIX) && !wantedIds.has(id));
  if (staleIds.length) await chrome.scripting.unregisterContentScripts({ ids: staleIds });
}

function queueSiteScriptsSync() {
  siteScriptsSync = siteScriptsSync
    .then(syncSiteScripts)
    .catch((error) => console.error("Extension: could not update the site scripts.", error));
  return siteScriptsSync;
}

async function injectContentScript(tabId, { skipIfLoaded }) {
  if (skipIfLoaded) {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => globalThis.__streamCropLoaded === true
    });
    if (frame?.result === true) return;
  }
  await chrome.scripting.insertCSS({ target: { tabId }, files: CONTENT_SCRIPT.css });
  await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_SCRIPT.js });
}

function ensureContentScript(tabId, { skipIfLoaded = false } = {}) {
  let pending = injections.get(tabId);
  if (!pending) {
    pending = injectContentScript(tabId, { skipIfLoaded }).finally(() => injections.delete(tabId));
    injections.set(tabId, pending);
  }
  return pending;
}

async function injectIntoOpenTabs(site) {
  const tabs = await chrome.tabs.query({ url: [...site.optionalOrigins] });
  await Promise.all(tabs.map(async (tab) => {
    if (!Number.isInteger(tab.id) || matchSite(tab.url) !== site) return;
    try {
      await ensureContentScript(tab.id, { skipIfLoaded: true });
    } catch (error) {
      console.error("Extension: could not start on an open tab.", error);
    }
  }));
}

async function onSiteAccessAdded() {
  await queueSiteScriptsSync();
  for (const site of OPTIONAL_SITES) {
    if (await hasSiteAccess(site)) await injectIntoOpenTabs(site);
  }
  await openAfterSiteAccess();
}

async function notifyRevokedSiteTabs(siteIds) {
  if (!siteIds.length) return;
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => (
    Number.isInteger(tab.id)
      ? chrome.tabs.sendMessage(tab.id, { type: "site-access-revoked", siteIds }).catch(() => {})
      : Promise.resolve()
  )));
}

async function onSiteAccessRemoved() {
  await queueSiteScriptsSync();
  const revokedSiteIds = [];
  for (const site of OPTIONAL_SITES) {
    if (!await hasSiteAccess(site)) revokedSiteIds.push(site.id);
  }
  await notifyRevokedSiteTabs(revokedSiteIds);
}

function queueSiteAccessChange(task) {
  siteAccessQueue = siteAccessQueue
    .then(task)
    .catch((error) => console.error("Extension: could not update site access.", error));
  return siteAccessQueue;
}

chrome.permissions.onAdded.addListener(() => {
  void queueSiteAccessChange(onSiteAccessAdded);
});

chrome.permissions.onRemoved.addListener(() => {
  void queueSiteAccessChange(onSiteAccessRemoved);
});

void queueSiteScriptsSync();

async function sendCropMessageToTab(tabId, message) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const site = matchSite(tab.url);
    const supportedPage = tab.active && isCandidatePage(site, tab.url) && await hasSiteAccess(site);
    if (!supportedPage) return { ok: false, reason: "unsupported-page" };
  } catch {
    return { ok: false, reason: "unsupported-page" };
  }

  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    try {
      await ensureContentScript(tabId);
      await chrome.tabs.sendMessage(tabId, message);
    } catch (error) {
      console.error("Extension: could not start.", error);
      return { ok: false, reason: "unavailable" };
    }
  }

  return { ok: true };
}

function openCropInTab(tabId) {
  return sendCropMessageToTab(tabId, { type: "open-crop" });
}

function openMenuInTab(tabId) {
  return sendCropMessageToTab(tabId, { type: "open-menu" });
}

function openToolbarMenuInTab(tabId) {
  return sendCropMessageToTab(tabId, { type: "open-toolbar-menu" });
}

async function openAfterSiteAccessNow(requestedTabId) {
  const { [PENDING_SITE_ACCESS_KEY]: pending } = await chrome.storage.session.get(PENDING_SITE_ACCESS_KEY);
  if (requestedTabId !== null) {
    if (pending?.tabId === requestedTabId) {
      await chrome.storage.session.remove(PENDING_SITE_ACCESS_KEY);
      if (pending.opened && pending.result?.ok === true) return pending.result;
    }
    return openToolbarMenuInTab(requestedTabId);
  }
  if (!pending || pending.opened || !(Date.now() - pending.requestedAt <= SITE_ACCESS_WAIT_MS)) return null;
  const site = OPTIONAL_SITES.find(({ id }) => id === pending.siteId);
  if (!site || !await hasSiteAccess(site)) return null;
  let result = { ok: false, reason: "unsupported-page" };
  try {
    const tab = await chrome.tabs.get(pending.tabId);
    if (matchSite(tab.url) === site) result = await openToolbarMenuInTab(pending.tabId);
  } catch {}
  await chrome.storage.session.set({ [PENDING_SITE_ACCESS_KEY]: { ...pending, opened: true, result } });
  return result;
}

function openAfterSiteAccess(requestedTabId = null) {
  const opening = siteAccessOpening.then(() => openAfterSiteAccessNow(requestedTabId));
  siteAccessOpening = opening.catch((error) => {
    console.error("Extension: could not open after site access was allowed.", error);
  });
  return opening;
}

function isPopupSender(sender) {
  if (sender.id !== chrome.runtime.id || typeof sender.url !== "string") return false;
  try {
    const url = new URL(sender.url);
    return url.protocol === "chrome-extension:" && url.pathname === POPUP_PATH;
  } catch {
    return false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) {
    return undefined;
  }

  if (
    isRuntimeMessage(message, "open-menu-in-tab")
    || isRuntimeMessage(message, "open-toolbar-menu-in-tab")
  ) {
    const validPopupRequest = isPopupSender(sender)
      && Number.isInteger(message.tabId)
      && message.tabId >= 0;
    if (!validPopupRequest) {
      sendResponse({ ok: false, reason: "invalid-request" });
      return false;
    }

    (async () => {
      try {
        sendResponse(await (
          message.type === "open-menu-in-tab" ? openMenuInTab(message.tabId)
            : message.afterSiteAccess === true ? openAfterSiteAccess(message.tabId)
              : openToolbarMenuInTab(message.tabId)
        ));
      } catch (error) {
        console.error("Extension: could not handle the popup request.", error);
        sendResponse({ ok: false, reason: "unavailable" });
      }
    })();
    return true;
  }

  if (isRuntimeMessage(message, "test-open-crop")) {
    const tabId = sender.tab?.id;
    if (!Number.isInteger(tabId) || tabId < 0) {
      sendResponse({ ok: false, reason: "invalid-request" });
      return false;
    }

    (async () => {
      try {
        sendResponse(await openCropInTab(tabId));
      } catch (error) {
        console.error("Extension: could not handle the request from the page.", error);
        sendResponse({ ok: false, reason: "unavailable" });
      }
    })();
    return true;
  }

  if (isRuntimeMessage(message, "set-page-volume")) {
    const tabId = sender.tab?.id;
    const site = matchSite(sender.url);
    const volume = message.volume;
    const validRequest = Number.isInteger(tabId) && typeof site?.setPageVolume === "function"
      && typeof volume === "number" && volume >= 0 && volume <= 1;
    if (!validRequest) {
      sendResponse({ ok: false, reason: "invalid-request" });
      return false;
    }
    chrome.scripting.executeScript({
      target: { tabId, frameIds: [sender.frameId ?? 0] },
      world: "MAIN",
      func: site.setPageVolume,
      args: [volume]
    }).then(
      ([frame] = []) => sendResponse({ ok: frame?.result === true }),
      () => sendResponse({ ok: false, reason: "unavailable" })
    );
    return true;
  }

  return undefined;
});
