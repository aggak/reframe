importScripts("core.js");

const {
  PROFILE_KEY_PREFIX,
  LEGACY_KEY_PREFIX,
  LEGACY_PROFILE_KEY_PREFIX,
  RETIRED_CHANNEL_POINTS_KEY_PREFIX,
  getChannelProfileKey,
  isRuntimeMessage
} = globalThis.StreamCropCore;
const POPUP_URL = chrome.runtime.getURL("src/popup/popup.html");
const SHORTCUT_SETTINGS_URL = "chrome://extensions/shortcuts";
const PROFILE_SHORTCUT_COMMANDS = Object.freeze({
  "activate-profile-1": 1,
  "activate-profile-2": 2,
  "activate-profile-3": 3
});

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const stored = await chrome.storage.local.get(null);
    const removedKeys = Object.keys(stored).filter((key) => (
      key.startsWith(LEGACY_KEY_PREFIX)
      || key.startsWith(RETIRED_CHANNEL_POINTS_KEY_PREFIX)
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

function isTrustedTwitchDocumentSender(sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0
      || !Number.isInteger(sender.tab?.id)) return false;
  try {
    return new URL(sender.url).origin === "https://www.twitch.tv";
  } catch {
    return false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) {
    return undefined;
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

  if (isRuntimeMessage(message, "open-shortcut-settings")) {
    if (!isTrustedTwitchDocumentSender(sender)) {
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
