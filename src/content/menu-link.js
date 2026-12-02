(() => {
  if (globalThis.StreamCropMenuLink) return;

  const { MENU_PORT_NAME, isRuntimeMessage } = globalThis.StreamCropCore;
  const UNAVAILABLE = Object.freeze({ ok: false, reason: "unavailable" });

  function create({ getState, runCommand, onPresenceChange }) {
    let port = null;
    let publishQueued = false;

    function post(target, message) {
      try {
        target.postMessage(message);
      } catch {}
    }

    function publish() {
      if (!port || publishQueued) return;
      publishQueued = true;
      queueMicrotask(() => {
        publishQueued = false;
        if (port) post(port, { type: "state", state: getState() });
      });
    }

    async function onMessage(message, source) {
      if (source !== port || !isRuntimeMessage(message, "command")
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
      onPresenceChange();
    }

    chrome.runtime.onConnect.addListener((nextPort) => {
      if (nextPort.name !== MENU_PORT_NAME || nextPort.sender?.id !== chrome.runtime.id) return;
      const previousPort = port;
      port = nextPort;
      previousPort?.disconnect();
      nextPort.onMessage.addListener(onMessage);
      nextPort.onDisconnect.addListener(onDisconnect);
      onPresenceChange();
      publish();
    });

    return {
      publish,
      close() {
        if (port) post(port, { type: "close" });
      },
      get open() { return Boolean(port); }
    };
  }

  globalThis.StreamCropMenuLink = Object.freeze({ create });
})();
