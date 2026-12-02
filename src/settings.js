(() => {
  if (globalThis.StreamCropSettings) return;

  function create({ elements, t }) {
    const core = globalThis.StreamCropCore;
    const events = core.createEventScope();
    const {
      settingsTitle,
      dataTitle,
      summary,
      deleteAll,
      retry,
      confirmPanel,
      confirmTitle,
      confirmDescription,
      cancelDelete,
      acceptDelete,
    } = elements;
    const document = deleteAll.ownerDocument;

    let storedData = {};
    let ownedKeys = [];
    let operation = "";
    let ready = false;
    let confirming = false;
    let destroyed = false;
    let closeConfirmation = null;
    const pendingReads = new Set();

    function setLabel(button, text) {
      const slot = button.querySelector("[data-stream-crop-button-label]");
      if (slot) slot.textContent = text;
      else button.textContent = text;
      if (button.dataset.streamCropIconOnly !== undefined) {
        button.setAttribute("aria-label", text);
        button.title = text;
      }
    }

    settingsTitle.textContent = t("Settings");
    dataTitle.textContent = t("Local data");
    setLabel(deleteAll, t("Delete all data"));
    setLabel(retry, t("Try again"));
    confirmTitle.textContent = t("Delete all data?");
    confirmDescription.textContent = t(
      "Permanently deletes all profiles and preferences."
    );
    setLabel(cancelDelete, t("Cancel"));
    setLabel(acceptDelete, t("Delete data"));

    function describeSavedData(keys) {
      if (keys.length === 0) return t("No saved data.");
      const channels = keys.filter((key) => key.startsWith(core.PROFILE_KEY_PREFIX)).length;
      if (channels === 0) return t("Saved preferences");
      if (channels === 1) return t("Profiles for 1 channel");
      return t("Profiles for {count} channels", { count: channels });
    }

    function setState(state, message) {
      if (destroyed) return;
      if (state === "loading" && !retry.hidden) {
        summary.style.minBlockSize = `${summary.getBoundingClientRect().height}px`;
      } else if (state !== "loading") {
        summary.style.minBlockSize = "";
      }
      summary.dataset.state = state;
      summary.textContent = message;
      deleteAll.disabled = state !== "ready" || Boolean(operation) || confirming;
      if (state !== "loading") retry.hidden = state !== "error";
      retry.disabled = state !== "error" || Boolean(operation);
    }

    function renderSavedData(message) {
      if (destroyed) return;
      ownedKeys = core.getOwnedStorageKeys(storedData);
      setState(ownedKeys.length ? "ready" : "empty", message ?? describeSavedData(ownedKeys));
    }

    function applyChanges(target, changes) {
      for (const [key, change] of Object.entries(changes)) {
        if (Object.hasOwn(change, "newValue")) target[key] = change.newValue;
        else delete target[key];
      }
    }

    function restoreOperationFocus(origin, target) {
      if (!destroyed && origin && target && !target.disabled && !target.hidden
        && document.activeElement === document.body) {
        target.focus({ preventScroll: true });
      }
    }

    async function readSnapshot() {
      const changesDuringRead = {};
      pendingReads.add(changesDuringRead);
      try {
        const stored = await chrome.storage.local.get(null);
        const snapshot = { ...stored };
        applyChanges(snapshot, changesDuringRead);
        return snapshot;
      } finally {
        pendingReads.delete(changesDuringRead);
      }
    }

    async function refresh() {
      if (destroyed || operation || confirming) return;
      const focusedRetry = document.activeElement === retry ? retry : null;
      operation = "loading";
      setState("loading", t("Checking saved data…"));
      try {
        const snapshot = await readSnapshot();
        if (destroyed) return;
        storedData = snapshot;
        ready = true;
        operation = "";
        renderSavedData();
        restoreOperationFocus(focusedRetry, deleteAll);
      } catch {
        if (destroyed) return;
        ready = false;
        ownedKeys = [];
        operation = "";
        setState("error", t("Could not load the saved data."));
        restoreOperationFocus(focusedRetry, retry);
      }
    }

    function requestConfirmation() {
      return new Promise((resolve) => {
        closeConfirmation = (confirmed) => {
          closeConfirmation = null;
          confirmPanel.hidden = true;
          deleteAll.hidden = false;
          resolve(confirmed);
        };
        confirmPanel.hidden = false;
        deleteAll.hidden = true;
        cancelDelete.focus({ preventScroll: true });
      });
    }

    function cancelConfirmation() {
      closeConfirmation?.(false);
    }

    function onAcceptDeleteClick() {
      closeConfirmation?.(true);
    }

    function onCancelDeleteClick() {
      cancelConfirmation();
    }

    function onConfirmationKeyDown(event) {
      if (event.key !== "Escape" || !confirming) return;
      event.preventDefault();
      event.stopPropagation();
      cancelConfirmation();
    }

    async function deleteAllData() {
      if (destroyed || operation || confirming || deleteAll.disabled) return;
      confirming = true;
      deleteAll.disabled = true;
      const confirmed = await requestConfirmation();
      if (destroyed) return;
      confirming = false;
      if (!confirmed) {
        renderSavedData();
        if (!deleteAll.disabled) deleteAll.focus({ preventScroll: true });
        return;
      }

      operation = "deleting";
      setState("loading", t("Deleting…"));
      try {
        const current = await readSnapshot();
        if (destroyed) return;
        const keys = core.getOwnedStorageKeys(current);
        if (keys.length) await chrome.storage.local.remove(keys);
        if (destroyed) return;
        const snapshot = await readSnapshot();
        if (destroyed) return;
        storedData = snapshot;
        ready = true;
        operation = "";
        renderSavedData(core.getOwnedStorageKeys(storedData).length
          ? undefined
          : t("Extension data deleted"));
        (deleteAll.disabled ? summary : deleteAll).focus({ preventScroll: true });
      } catch {
        if (destroyed) return;
        ready = false;
        operation = "";
        setState("error", t("Could not delete the saved data."));
        if (document.activeElement === document.body) retry.focus({ preventScroll: true });
      }
    }

    function onStorageChanged(changes, area) {
      if (destroyed || area !== "local") return;
      const relevantKeys = core.getOwnedStorageKeys(changes);
      if (!relevantKeys.length) return;
      const relevantChanges = Object.fromEntries(relevantKeys.map((key) => [key, changes[key]]));
      for (const pending of pendingReads) Object.assign(pending, relevantChanges);
      applyChanges(storedData, relevantChanges);
      if (!ready || operation) return;
      renderSavedData();
    }

    function onDeleteAllClick() {
      void deleteAllData();
    }
    function onRetryClick() {
      void refresh();
    }
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      chrome.storage.onChanged.removeListener(onStorageChanged);
      events.clear();
      cancelConfirmation();
      pendingReads.clear();
    }

    chrome.storage.onChanged.addListener(onStorageChanged);
    events.listen(deleteAll, "click", onDeleteAllClick);
    events.listen(retry, "click", onRetryClick);
    events.listen(cancelDelete, "click", onCancelDeleteClick);
    events.listen(acceptDelete, "click", onAcceptDeleteClick);
    events.listen(confirmPanel, "keydown", onConfirmationKeyDown);
    void refresh();
    return { destroy };
  }

  globalThis.StreamCropSettings = Object.freeze({ create });
})();
