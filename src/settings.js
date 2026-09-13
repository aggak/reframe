(() => {
  if (globalThis.StreamCropSettings) return;

  function create({ elements, t, onUpdate, onDeletingChange }) {
    const core = globalThis.StreamCropCore;
    const events = core.createEventScope();
    const autoClaimKey = core.CHANNEL_POINTS_AUTO_CLAIM_KEY;
    const {
      settingsTitle,
      autoClaim,
      autoClaimLabel,
      autoClaimStatus,
      retrySettings,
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
    const document = autoClaim.ownerDocument;

    let storedData = {};
    let ownedKeys = [];
    let operation = "";
    let ready = false;
    let confirming = false;
    let destroyed = false;
    let closeConfirmation = null;
    let confirmationViewPreserved = false;
    let pendingPreference = null;
    let savingFeedbackTimer = null;
    const pendingReads = new Set();

    // Preserve icon and label slots when translating buttons.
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
    autoClaimLabel.textContent = t("Channel Points bonuses");
    dataTitle.textContent = t("Local data");
    setLabel(deleteAll, t("Delete all data"));
    setLabel(retry, t("Try again"));
    setLabel(retrySettings, t("Try again"));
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
      notifyUpdate();
    }

    function renderSavedData(message) {
      if (destroyed) return;
      ownedKeys = core.getOwnedStorageKeys(storedData);
      setState(ownedKeys.length ? "ready" : "empty", message ?? describeSavedData(ownedKeys));
    }

    function renderPreference(message, error = false) {
      if (destroyed) return;
      clearSavingFeedback();
      autoClaim.checked = ready && storedData[autoClaimKey] === true;
      // Keep the mixed state until storage confirms whether collection is enabled.
      autoClaim.indeterminate = !ready && (error || autoClaim.indeterminate === true);
      autoClaim.disabled = !ready || Boolean(operation) || confirming;
      autoClaim.setAttribute("aria-disabled", String(autoClaim.disabled));
      autoClaimStatus.dataset.state = error ? "error" : operation || "ready";
      autoClaimStatus.textContent = message ?? t(autoClaim.checked
        ? "Automatic collection is on for all channels."
        : "Automatic collection is off for all channels.");
      if (!operation) retrySettings.hidden = ready;
      retrySettings.disabled = Boolean(operation);
      notifyUpdate();
    }

    function applyChanges(target, changes) {
      for (const [key, change] of Object.entries(changes)) {
        if (Object.hasOwn(change, "newValue")) target[key] = change.newValue;
        else delete target[key];
      }
    }

    function restoreOperationFocus(origin, target) {
      // Restore lost focus only if the user has not moved to another control.
      if (!destroyed && origin && document.activeElement === document.body) {
        target.focus({ preventScroll: true });
      }
    }

    async function readSnapshot() {
      // Overlay changes received during get() so a stale read cannot re-enable collection.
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
      const focusedRetry = [retrySettings, retry].includes(document.activeElement)
        ? document.activeElement
        : null;
      operation = "loading";
      renderPreference(t("Loading setting…"));
      setState("loading", t("Checking saved data…"));
      try {
        const snapshot = await readSnapshot();
        if (destroyed) return;
        storedData = snapshot;
        ready = true;
        operation = "";
        renderPreference();
        renderSavedData();
        restoreOperationFocus(focusedRetry, autoClaim);
      } catch {
        if (destroyed) return;
        ready = false;
        ownedKeys = [];
        operation = "";
        renderPreference(t("Could not load this setting."), true);
        setState("error", t("Could not load the saved data."));
        restoreOperationFocus(focusedRetry, focusedRetry);
      }
    }

    async function saveAutoClaim() {
      if (destroyed) return;
      if (autoClaim.disabled || operation || !ready || confirming) {
        autoClaim.checked = pendingPreference ?? (ready && storedData[autoClaimKey] === true);
        return;
      }
      const enabled = autoClaim.checked === true;
      const focusedControl = document.activeElement === autoClaim ? autoClaim : null;
      operation = "saving";
      pendingPreference = enabled;
      const savedKey = autoClaimKey;
      // Keep native focus and hover while blocking repeat activation.
      autoClaim.setAttribute("aria-disabled", "true");
      autoClaimStatus.dataset.state = "saving";
      autoClaimStatus.style.minBlockSize = `${autoClaimStatus.getBoundingClientRect().height}px`;
      savingFeedbackTimer = setTimeout(() => {
        savingFeedbackTimer = null;
        if (destroyed || operation !== "saving") return;
        autoClaimStatus.textContent = t("Saving…");
        notifyUpdate();
      }, 300);
      deleteAll.disabled = true;
      notifyUpdate();
      let written = false;
      try {
        await chrome.storage.local.set({ [savedKey]: enabled });
        if (destroyed) return;
        written = true;
        // Read back writes that another options page may have already replaced.
        const snapshot = await readSnapshot();
        if (destroyed) return;
        storedData = snapshot;
        operation = "";
        renderPreference();
        renderSavedData();
      } catch {
        if (destroyed) return;
        operation = "";
        if (written) {
          ready = false;
          renderPreference(t("Could not load this setting."), true);
          setState("error", t("Could not load the saved data."));
        } else {
          renderPreference(t("Could not save this setting."), true);
          renderSavedData();
        }
      } finally {
        restoreOperationFocus(focusedControl, ready ? autoClaim : retrySettings);
      }
    }

    function clearSavingFeedback() {
      clearTimeout(savingFeedbackTimer);
      savingFeedbackTimer = null;
      pendingPreference = null;
      autoClaimStatus.style.minBlockSize = "";
    }

    function requestConfirmation() {
      return new Promise((resolve) => {
        closeConfirmation = (confirmed, { restoreFocus = true, preserveView = false } = {}) => {
          closeConfirmation = null;
          confirmationViewPreserved = preserveView;
          if (!preserveView) {
            confirmPanel.hidden = true;
            deleteAll.hidden = false;
            notifyUpdate();
          }
          resolve({ confirmed: !destroyed && confirmed, restoreFocus });
        };
        confirmPanel.hidden = false;
        deleteAll.hidden = true;
        notifyUpdate();
        cancelDelete.focus({ preventScroll: true });
      });
    }

    function cancelConfirmation(options) {
      closeConfirmation?.(false, options);
    }

    function resetConfirmationView() {
      if (destroyed || !confirmationViewPreserved) return;
      confirmationViewPreserved = false;
      confirmPanel.hidden = true;
      deleteAll.hidden = false;
      renderPreference();
      renderSavedData();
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
      renderPreference();
      deleteAll.disabled = true;
      const { confirmed, restoreFocus } = await requestConfirmation();
      if (destroyed) return;
      confirming = false;
      if (!confirmed) {
        if (confirmationViewPreserved) return;
        renderPreference();
        renderSavedData();
        if (restoreFocus) (deleteAll.disabled ? autoClaim : deleteAll).focus({ preventScroll: true });
        return;
      }

      operation = "deleting";
      renderPreference(t("Deleting…"));
      setState("loading", t("Deleting…"));
      try {
        onDeletingChange?.(true);
        // Include concurrent additions while deleting only extension-owned keys.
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
        renderPreference();
        renderSavedData(core.getOwnedStorageKeys(storedData).length
          ? undefined
          : t("Extension data deleted"));
        autoClaim.focus({ preventScroll: true });
      } catch {
        if (destroyed) return;
        ready = false;
        operation = "";
        renderPreference(t("Could not load this setting."), true);
        setState("error", t("Could not delete the saved data."));
      } finally {
        if (!destroyed) onDeletingChange?.(false);
      }
    }

    function onStorageChanged(changes, area) {
      if (destroyed || area !== "local") return;
      const relevantKeys = core.getOwnedStorageKeys(changes);
      if (!relevantKeys.length) return;
      const relevantChanges = Object.fromEntries(relevantKeys.map((key) => [key, changes[key]]));
      for (const pending of pendingReads) Object.assign(pending, relevantChanges);
      applyChanges(storedData, relevantChanges);
      if (!ready) return;
      if (Object.hasOwn(relevantChanges, autoClaimKey)) {
        if (operation !== "saving") autoClaim.checked = storedData[autoClaimKey] === true;
        if (!operation) renderPreference();
      }
      if (!operation) renderSavedData();
    }

    function onAutoClaimChange() {
      void saveAutoClaim();
    }
    function onAutoClaimClick(event) {
      if (operation || !ready || confirming) event.preventDefault();
    }
    function onDeleteAllClick() {
      void deleteAllData();
    }
    function onRetryClick() {
      void refresh();
    }
    function notifyUpdate() {
      if (!destroyed) onUpdate?.();
    }
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearSavingFeedback();
      chrome.storage.onChanged.removeListener(onStorageChanged);
      events.clear();
      cancelConfirmation({ restoreFocus: false });
      pendingReads.clear();
    }

    chrome.storage.onChanged.addListener(onStorageChanged);
    events.listen(autoClaim, "change", onAutoClaimChange);
    events.listen(autoClaim, "click", onAutoClaimClick);
    events.listen(deleteAll, "click", onDeleteAllClick);
    events.listen(retry, "click", onRetryClick);
    events.listen(retrySettings, "click", onRetryClick);
    events.listen(cancelDelete, "click", onCancelDeleteClick);
    events.listen(acceptDelete, "click", onAcceptDeleteClick);
    events.listen(confirmPanel, "keydown", onConfirmationKeyDown);
    void refresh();
    return { destroy, cancelConfirmation, resetConfirmationView };
  }

  globalThis.StreamCropSettings = Object.freeze({ create });
})();
