(() => {
  if (globalThis.StreamCropMenuLink) return;

  const { MENU_PORT_NAME, isRuntimeMessage } = globalThis.StreamCropCore;
  const UNAVAILABLE = Object.freeze({ ok: false, reason: "unavailable" });

  function create({ getState, runCommand, onPresenceChange }) {
    let port = null;
    let publishQueued = false;
    let disconnectCount = 0;
    let enabled = true;

    function post(target, message) {
      try {
        target.postMessage(message);
      } catch {}
    }

    function publish() {
      if (!enabled || !port || publishQueued) return;
      publishQueued = true;
      queueMicrotask(() => {
        publishQueued = false;
        if (enabled && port) post(port, { type: "state", state: getState() });
      });
    }

    async function onMessage(message, source) {
      if (!enabled || source !== port || !isRuntimeMessage(message, "command")
        || typeof message.command !== "string") return;
      let result = null;
      try {
        result = await runCommand(message);
      } catch {}
      post(source, { type: "result", id: message.id, result: result ?? UNAVAILABLE });
    }

    function onDisconnect(source) {
      if (source !== port) return;
      port = null;
      disconnectCount += 1;
      onPresenceChange();
    }

    function onConnect(nextPort) {
      if (!enabled || nextPort.name !== MENU_PORT_NAME || nextPort.sender?.id !== chrome.runtime.id) return;
      const previousPort = port;
      port = nextPort;
      previousPort?.disconnect();
      nextPort.onMessage.addListener(onMessage);
      nextPort.onDisconnect.addListener(onDisconnect);
      onPresenceChange();
      publish();
    }

    function enable() {
      if (enabled) return;
      enabled = true;
      chrome.runtime.onConnect.addListener(onConnect);
    }

    function disable() {
      if (!enabled) return;
      enabled = false;
      chrome.runtime.onConnect.removeListener(onConnect);
      const activePort = port;
      port = null;
      if (activePort) {
        post(activePort, { type: "close" });
        try {
          activePort.disconnect();
        } catch {}
        disconnectCount += 1;
        onPresenceChange();
      }
    }

    chrome.runtime.onConnect.addListener(onConnect);

    return {
      publish,
      close() {
        if (port) post(port, { type: "close" });
      },
      enable,
      disable,
      get open() { return Boolean(port); },
      get disconnectCount() { return disconnectCount; }
    };
  }

  globalThis.StreamCropMenuLink = Object.freeze({ create });
})();
