importScripts("core.js");

const {
  CHANNEL_POINTS_AUTO_CLAIM_KEY,
  PROFILE_KEY_PREFIX,
  LEGACY_KEY_PREFIX,
  LEGACY_PROFILE_KEY_PREFIX,
  LEGACY_CHANNEL_POINTS_AUTO_CLAIM_KEY,
  getChannelProfileKey,
  getPointsChannelFromUrl,
  getOwnedStorageKeys,
  isRuntimeMessage
} = globalThis.StreamCropCore;
const POINTS_ATTEMPTS_KEY = "__stream_crop_bonus_attempts";
const POINTS_COOLDOWN_MS = 60000;
// Only serializes in-flight requests. Cooldowns survive worker restarts in session storage.
let pointsRequestPending = false;
const POPUP_URL = chrome.runtime.getURL("src/popup/popup.html");
const SHORTCUT_SETTINGS_URL = "chrome://extensions/shortcuts";
const PROFILE_SHORTCUT_COMMANDS = Object.freeze({
  "activate-profile-1": 1,
  "activate-profile-2": 2,
  "activate-profile-3": 3
});
// The popup manages profiles by asking the tab that owns the video to apply the change.
const PROFILE_REQUEST_TYPES = new Set([
  "get-profile-state",
  "select-frame",
  "select-profile",
  "create-profile",
  "rename-profile",
  "delete-profile",
  "set-auto-start"
]);

// Carry what the current build reads out of the renamed namespace and drop the rest.
chrome.runtime.onInstalled.addListener(async () => {
  try {
    const stored = await chrome.storage.local.get(null);
    const legacyKeys = Object.keys(stored).filter((key) => key.startsWith(LEGACY_KEY_PREFIX));
    if (!legacyKeys.length) return;
    const carried = {};
    for (const key of legacyKeys) {
      const renamed = key.startsWith(LEGACY_PROFILE_KEY_PREFIX)
        ? `${PROFILE_KEY_PREFIX}${key.slice(LEGACY_PROFILE_KEY_PREFIX.length)}`
        : key === LEGACY_CHANNEL_POINTS_AUTO_CLAIM_KEY ? CHANNEL_POINTS_AUTO_CLAIM_KEY : "";
      // Data already written under the current keys wins over the copy left behind.
      if (renamed && !Object.hasOwn(stored, renamed)) carried[renamed] = stored[key];
    }
    if (Object.keys(carried).length) await chrome.storage.local.set(carried);
    await chrome.storage.local.remove(legacyKeys);
  } catch (error) {
    console.error("Extension: could not move data out of the legacy keys.", error);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (!Object.hasOwn(changes, CHANNEL_POINTS_AUTO_CLAIM_KEY)
      || changes[CHANNEL_POINTS_AUTO_CLAIM_KEY].newValue === true || pointsRequestPending) return;
  pointsRequestPending = true;
  (async () => {
    try {
      await savePointsAttempts({});
    } catch {
      // Cleanup is best effort; authorization always rechecks the global preference.
    } finally {
      pointsRequestPending = false;
    }
  })();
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

async function sendCropMessageToTab(tabId, message) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const url = new URL(tab.url ?? "");
    const supportedPage = tab.active
      && url.protocol === "https:"
      && url.hostname === "www.twitch.tv"
      && Boolean(getChannelProfileKey(url.pathname));
    if (!supportedPage) return { ok: false, reason: "unsupported-page" };
  } catch {
    return { ok: false, reason: "unsupported-page" };
  }

  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    try {
      const contentScript = chrome.runtime.getManifest().content_scripts[0];
      await chrome.scripting.insertCSS({
        target: { tabId },
        files: contentScript.css
      });
      await chrome.scripting.executeScript({
        target: { tabId },
        files: contentScript.js
      });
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

function isPopupSender(sender) {
  return sender.id === chrome.runtime.id && sender.url === POPUP_URL;
}

async function forwardProfileRequest(tabId, request) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const url = new URL(tab.url ?? "");
    if (url.protocol !== "https:"
        || url.hostname !== "www.twitch.tv"
        || !getChannelProfileKey(url.pathname)) {
      return { ok: false, reason: "unsupported-page" };
    }
  } catch {
    return { ok: false, reason: "unsupported-page" };
  }

  try {
    // The content script answers only while a mode owns the video.
    return await chrome.tabs.sendMessage(tabId, request) ?? { ok: false, reason: "not-ready" };
  } catch {
    return { ok: false, reason: "not-ready" };
  }
}

function isTrustedTwitchContentSender(sender) {
  if (sender.id !== chrome.runtime.id || !Number.isInteger(sender.tab?.id)) return false;
  try {
    const url = new URL(sender.url ?? "");
    return url.protocol === "https:"
      && url.hostname === "www.twitch.tv"
      && Boolean(getChannelProfileKey(url.pathname));
  } catch {
    return false;
  }
}

function isTrustedTwitchDocumentSender(sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0
      || !Number.isInteger(sender.tab?.id)) return false;
  try {
    return new URL(sender.url).origin === "https://www.twitch.tv";
  } catch {
    return false;
  }
}

async function savePointsAttempts(attempts) {
  if (Object.keys(attempts).length) {
    await chrome.storage.session.set({ [POINTS_ATTEMPTS_KEY]: attempts });
  } else {
    await chrome.storage.session.remove(POINTS_ATTEMPTS_KEY);
  }
}

async function authorizePointsClaim(message, sender) {
  if (!isTrustedTwitchDocumentSender(sender)) return { ok: false };
  // Requests from another tab can try again on its next moderate scan.
  if (pointsRequestPending) return { ok: false };
  pointsRequestPending = true;
  try {
    const tab = await chrome.tabs.get(sender.tab.id);
    // sender.url is the document's original URL, even after Twitch pushState.
    // Trust it only for origin; the current tab must match the requested channel.
    const channel = getPointsChannelFromUrl(tab.url);
    if (!channel || message.channel !== channel) return { ok: false };
    const preferenceKey = CHANNEL_POINTS_AUTO_CLAIM_KEY;
    const stored = await chrome.storage.local.get(preferenceKey);
    if (stored[preferenceKey] !== true) return { ok: false };
    const session = await chrome.storage.session.get(POINTS_ATTEMPTS_KEY);
    const previous = session[POINTS_ATTEMPTS_KEY];
    const now = Date.now();
    const attempts = Object.create(null);
    if (previous && typeof previous === "object" && !Array.isArray(previous)) {
      for (const [name, time] of Object.entries(previous)) {
        if (/^[a-z0-9_]{1,25}$/.test(name) && Number.isFinite(time)
            && now - time < POINTS_COOLDOWN_MS && now >= time) attempts[name] = time;
      }
    }
    if (Object.hasOwn(attempts, channel)) return { ok: false };
    attempts[channel] = now;
    await chrome.storage.session.set({ [POINTS_ATTEMPTS_KEY]: attempts });
    // A disable/delete may have arrived while the session write was pending.
    const current = await chrome.storage.local.get(preferenceKey);
    if (current[preferenceKey] !== true) {
      await savePointsAttempts({});
      return { ok: false };
    }
    return { ok: true };
  } catch {
    return { ok: false };
  } finally {
    pointsRequestPending = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) {
    return undefined;
  }

  if (isRuntimeMessage(message, "authorize-channel-points-claim")) {
    (async () => sendResponse(await authorizePointsClaim(message, sender)))();
    return true;
  }

  if (isRuntimeMessage(message, "get-action-shortcut")) {
    (async () => {
      try {
        const commands = await chrome.commands.getAll();
        const actionCommand = commands.find(({ name }) => name === "_execute_action");
        sendResponse({ shortcut: actionCommand?.shortcut ?? "" });
      } catch {
        sendResponse({ shortcut: "" });
      }
    })();
    return true;
  }

  if (isRuntimeMessage(message, "get-profile-shortcuts")) {
    (async () => {
      try {
        const commands = await chrome.commands.getAll();
        const shortcuts = Object.entries(PROFILE_SHORTCUT_COMMANDS).map(([name, shortcutSlot]) => ({
          shortcutSlot,
          shortcut: commands.find((command) => command.name === name)?.shortcut ?? ""
        }));
        sendResponse({ shortcuts });
      } catch {
        sendResponse({ shortcuts: null });
      }
    })();
    return true;
  }

  if (isRuntimeMessage(message, "popup-profile-request")) {
    const validPopupRequest = isPopupSender(sender)
      && Number.isInteger(message.tabId)
      && message.tabId >= 0
      && PROFILE_REQUEST_TYPES.has(message.request?.type);
    if (!validPopupRequest) {
      sendResponse({ ok: false, reason: "invalid-request" });
      return false;
    }

    (async () => {
      try {
        sendResponse(await forwardProfileRequest(message.tabId, message.request));
      } catch (error) {
        console.error("Extension: could not forward the profile request.", error);
        sendResponse({ ok: false, reason: "unavailable" });
      }
    })();
    return true;
  }

  if (isRuntimeMessage(message, "open-shortcut-settings")) {
    if (!isTrustedTwitchContentSender(sender) && !isPopupSender(sender)) {
      sendResponse({ ok: false, reason: "invalid-request" });
      return false;
    }
    (async () => {
      try {
        await chrome.tabs.create({ url: SHORTCUT_SETTINGS_URL });
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false, reason: "unavailable" });
      }
    })();
    return true;
  }

  if (isRuntimeMessage(message, "delete-local-data")) {
    if (!isTrustedTwitchContentSender(sender)) {
      sendResponse({ ok: false, reason: "invalid-request" });
      return false;
    }
    (async () => {
      try {
        const stored = await chrome.storage.local.get(null);
        const keysToRemove = getOwnedStorageKeys(stored);
        if (keysToRemove.length) await chrome.storage.local.remove(keysToRemove);
        sendResponse({ ok: true, removed: keysToRemove.length });
      } catch {
        sendResponse({ ok: false, reason: "unavailable" });
      }
    })();
    return true;
  }

  // Only the extension itself can open its popup, so the video panel asks for it here.
  if (isRuntimeMessage(message, "open-extension-popup")) {
    if (!isTrustedTwitchContentSender(sender)) {
      sendResponse({ ok: false, reason: "invalid-request" });
      return false;
    }
    (async () => {
      try {
        if (typeof chrome.action.openPopup !== "function") {
          sendResponse({ ok: false, reason: "unavailable" });
          return;
        }
        const windowId = sender.tab?.windowId;
        await chrome.action.openPopup(Number.isInteger(windowId) ? { windowId } : {});
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false, reason: "unavailable" });
      }
    })();
    return true;
  }

  if (isRuntimeMessage(message, "open-crop-in-tab")) {
    const validPopupRequest = isPopupSender(sender)
      && Number.isInteger(message.tabId)
      && message.tabId >= 0;
    if (!validPopupRequest) {
      sendResponse({ ok: false, reason: "invalid-request" });
      return false;
    }

    (async () => {
      try {
        sendResponse(await openCropInTab(message.tabId));
      } catch (error) {
        console.error("Extension: could not handle the popup request.", error);
        sendResponse({ ok: false, reason: "unavailable" });
      }
    })();
    return true;
  }

  return undefined;
});
