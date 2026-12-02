(() => {
  if (globalThis.StreamCropControlMenu) return;

  function create({ panel, header, title, homeElements, profileRow, displaySection,
    getProfileState, request, createButton, t, onUpdate, initialView = "" }) {
    const core = globalThis.StreamCropCore;
    const events = core.createEventScope();
    const document = panel.ownerDocument;
    const views = new Map();
    const links = new Map();
    let view = "";
    let destroyed = false;
    let busy = false;
    let creating = false;
    let state = null;
    let renderedProfileId = "";
    let renderedName = "";
    let settings = null;
    let shortcuts = null;

    function element(tag, part, text) {
      const node = document.createElement(tag);
      node.dataset.streamCropMenuPart = part;
      node.id = `${core.ROOT_ID}_menu_${part}`;
      if (text) node.textContent = t(text);
      return node;
    }
    function action(label, part, icon = "right", kind = "secondary") {
      const iconOnly = ["save-profile", "new-profile", "delete-profile", "delete-all"].includes(part);
      const button = createButton(label, icon, { kind, iconOnly });
      button.dataset.streamCropMenuAction = part;
      return button;
    }
    function field(text, part, type = "text") {
      const label = element("label", `${part}-label`);
      const input = element("input", part);
      input.type = type;
      label.htmlFor = input.id;
      const caption = element("span", `${part}-caption`, text);
      label.append(...(type === "checkbox" ? [input, caption] : [caption, input]));
      return { label, input, caption };
    }
    const navigation = element("nav", "navigation");
    navigation.setAttribute("aria-label", t("Menu"));
    const back = createButton("Back to menu", "left", { kind: "tertiary", iconOnly: true });
    back.dataset.streamCropPanelBack = "";
    back.title = t("Back to menu");
    header.prepend(back);
    homeElements[0].after(navigation);

    function addView(key, label, body) {
      body.dataset.streamCropMenuView = key;
      body.hidden = true;
      const button = action(label, key, { profiles: "profiles", display: "stream", settings: "sliders" }[key], "tertiary");
      button.setAttribute("aria-controls", body.id);
      button.setAttribute("aria-expanded", "false");
      navigation.append(button);
      panel.append(body);
      views.set(key, { body, label });
      links.set(key, button);
      events.listen(button, "click", () => show(key, { focus: true }));
    }

    const profiles = element("div", "profiles");
    const count = element("p", "profile-count");
    const form = element("form", "profile-form");
    form.noValidate = true;
    const hint = element("p", "profile-hint", "Name the profile before choosing its crop.");
    const nameField = field("Name", "profile-name");
    nameField.input.name = "profileName";
    nameField.input.maxLength = 32;
    nameField.input.autocomplete = "off";
    nameField.input.required = true;
    const nameRow = element("div", "name-row");
    const save = action("Save", "save-profile", "check", "primary");
    save.type = "submit";
    nameRow.append(nameField.label, save);
    const message = element("output", "profile-message");
    message.setAttribute("aria-live", "polite");
    nameField.input.setAttribute("aria-describedby", message.id);
    const actions = element("div", "profile-actions");
    const createProfile = action("New profile", "new-profile", "plus");
    const cancel = action("Cancel", "cancel-profile", "close");
    const remove = action("Delete profile", "delete-profile", "trash", "danger");
    actions.append(createProfile, remove, cancel);
    const autoStart = field("Open automatically", "auto-start", "checkbox");
    const shortcut = action("Keyboard shortcut", "profile-shortcut", "keyboard");
    form.append(hint, nameRow, message, actions);
    const activeSummary = element("span", "active-profile");
    activeSummary.setAttribute("aria-hidden", "true");
    if (profileRow) {
      profiles.append(count, form, shortcut, autoStart.label);
      addView("profiles", "Profiles", profiles);
      links.get("profiles").append(activeSummary);
    }
    if (displaySection) {
      const display = element("div", "display");
      display.append(displaySection);
      addView("display", "Display", display);
    }

    const settingsView = element("div", "settings");
    settingsView.dataset.streamCropSettings = "";
    const settingsTitle = element("h3", "settings-title", "Settings");
    settingsTitle.hidden = true;
    const autoClaim = field("Channel Points bonuses", "auto-claim", "checkbox");
    autoClaim.input.disabled = true;
    const autoClaimStatus = element("span", "auto-claim-status");
    autoClaimStatus.setAttribute("role", "status");
    autoClaim.input.setAttribute("aria-labelledby", autoClaim.caption.id);
    autoClaim.input.setAttribute("aria-describedby", autoClaimStatus.id);
    autoClaim.label.replaceChildren(autoClaim.caption, autoClaimStatus, autoClaim.input);
    const retrySettings = action("Try again", "retry-settings", "refresh");
    retrySettings.hidden = true;
    const data = element("section", "local-data");
    const dataTitle = element("h3", "data-title", "Local data");
    data.setAttribute("aria-labelledby", dataTitle.id);
    const privacyNotice = element("p", "privacy-notice", "Profiles and preferences are saved on this device.");
    privacyNotice.dataset.streamCropPrivacyNotice = "";
    const summary = element("p", "data-summary");
    summary.setAttribute("role", "status");
    const deleteAll = action("Delete all data", "delete-all", "trash", "danger");
    deleteAll.disabled = true;
    deleteAll.setAttribute("aria-describedby", summary.id);
    const retry = action("Try again", "retry-data", "refresh");
    retry.hidden = true;
    const confirmPanel = element("section", "confirm-delete");
    confirmPanel.hidden = true;
    const confirmTitle = element("h3", "confirm-title");
    const confirmDescription = element("p", "confirm-description");
    confirmPanel.setAttribute("aria-labelledby", confirmTitle.id);
    confirmPanel.setAttribute("aria-describedby", confirmDescription.id);
    const confirmActions = element("div", "confirm-actions");
    const cancelDelete = action("Cancel", "cancel-delete", "close");
    const acceptDelete = action("Delete data", "accept-delete", "trash", "danger");
    confirmActions.append(cancelDelete, acceptDelete);
    confirmPanel.append(confirmTitle, confirmDescription, confirmActions);
    const dataHeading = element("div", "data-heading");
    const dataCopy = element("div", "data-copy");
    dataCopy.append(dataTitle, summary);
    dataHeading.append(dataCopy, deleteAll);
    data.append(dataHeading, privacyNotice, retry, confirmPanel);
    settingsView.append(settingsTitle, autoClaim.label, retrySettings, data);
    addView("settings", "Settings", settingsView);

    function syncProfileSwitcher() {
      if (!profileRow) return;
      const switchable = !creating && (state?.profiles?.length ?? 0) > 1;
      profileRow.hidden = !switchable || Boolean(view);
      const active = state?.profiles?.find(({ id }) => id === state.activeProfileId);
      activeSummary.textContent = switchable ? "" : (active?.name ?? "");
    }

    function show(next = "", { focus = false } = {}) {
      if (next && !views.has(next)) next = "";
      const previous = view;
      if (previous === "settings" && next !== previous) settings?.cancelConfirmation({ restoreFocus: false });
      settings?.resetConfirmationView();
      view = next;
      if (profileRow && view === "profiles" && previous !== "profiles" && shortcuts !== null) void loadShortcuts();
      panel.dataset.streamCropMenuPage = view || "home";
      title.textContent = t(views.get(view)?.label ?? "Reframe");
      title.dataset.streamCropStatusKind = view || "controls";
      back.hidden = !view;
      navigation.hidden = Boolean(view);
      for (const item of homeElements) item.hidden = Boolean(view);
      for (const [key, { body }] of views) {
        body.hidden = key !== view;
        links.get(key).setAttribute("aria-expanded", String(key === view));
      }
      syncProfileSwitcher();
      panel.scrollTop = 0;
      onUpdate?.();
      if (focus) (view ? back : links.get(previous))?.focus({ preventScroll: true });
    }

    function setMessage(text = "", error = false) {
      message.textContent = text;
      message.dataset.tone = error ? "error" : "neutral";
      if (!error) nameField.input.removeAttribute("aria-invalid");
      onUpdate?.();
    }
    function update(nextState = getProfileState?.()) {
      if (destroyed || !profileRow || !nextState?.profiles?.length) return;
      state = nextState;
      const active = state.profiles.find(({ id }) => id === state.activeProfileId);
      if (!active) return;
      if (active.id !== renderedProfileId) {
        creating = false;
        nameField.input.value = active.name;
        setMessage();
      } else if (!creating && nameField.input.value === renderedName) {
        nameField.input.value = active.name;
      }
      renderedProfileId = active.id;
      renderedName = active.name;
      links.get("profiles").setAttribute("aria-label", `${t("Profiles")}: ${active.name}`);
      count.textContent = t("{total} of {count}", { total: state.profiles.length, count: state.limit });
      syncProfileSwitcher();
      hint.hidden = !creating;
      save.querySelector("[data-stream-crop-button-label]").textContent = t(creating ? "Create" : "Save");
      save.setAttribute("aria-label", t(creating ? "Create" : "Save"));
      save.title = save.getAttribute("aria-label");
      createProfile.hidden = creating || state.profiles.length >= state.limit;
      remove.hidden = creating || state.profiles.length <= 1;
      cancel.hidden = !creating;
      autoStart.input.checked = state.autoStart === true;
      shortcut.hidden = creating;
      const key = shortcuts?.find(({ shortcutSlot }) => shortcutSlot === active.shortcutSlot)?.shortcut;
      const shortcutText = shortcuts === null ? t("Checking shortcut…") : key || t("Not assigned");
      shortcut.querySelector("[data-stream-crop-button-label]").textContent =
        `${t("Shortcut {number}", { number: active.shortcutSlot })}: ${shortcutText}`;
      shortcut.setAttribute("aria-label", t("Change shortcut {number} ({shortcut}) in Chrome.", {
        number: active.shortcutSlot, shortcut: shortcutText
      }));
      shortcut.title = shortcut.getAttribute("aria-label");
      const locked = busy || state.busy;
      profiles.setAttribute("aria-busy", String(Boolean(locked)));
      for (const control of [nameField.input, save, createProfile, remove, cancel, autoStart.input, shortcut]) {
        control.disabled = Boolean(locked) && document.activeElement !== control;
        control.setAttribute("aria-disabled", String(Boolean(locked)));
      }
      onUpdate?.();
    }

    async function run(messageToSend, successText) {
      if (destroyed || busy || state?.busy) return;
      busy = true;
      update();
      try {
        const response = await request(messageToSend);
        if (destroyed) return;
        if (!response?.ok) {
          const reason = response?.reason;
          setMessage(t(reason === "duplicate-name" ? "That profile name is already in use."
            : reason === "empty-name" ? "Enter a profile name."
              : "Could not update the profiles."), true);
        } else {
          if (response.state) state = response.state;
          if (successText) setMessage(t(successText));
        }
      } catch {
        if (!destroyed) setMessage(t("Could not update the profiles."), true);
      } finally {
        busy = false;
        if (!destroyed) update();
      }
    }

    events.listen(back, "click", () => show("", { focus: true }));
    events.listen(nameField.input, "input", () => setMessage());
    events.listen(form, "submit", (event) => {
      event.preventDefault();
      if (busy || state?.busy) return;
      const name = core.normalizeProfileName(nameField.input.value, "");
      const duplicate = state.profiles.some(profile => profile.name.toLocaleLowerCase("en") === name.toLocaleLowerCase("en")
        && (creating || profile.id !== state.activeProfileId));
      if (!name || duplicate) {
        nameField.input.setAttribute("aria-invalid", "true");
        setMessage(t(duplicate ? "That profile name is already in use." : "Enter a profile name."), true);
        nameField.input.focus();
        return;
      }
      void run(creating ? { type: "create-profile", name }
        : { type: "rename-profile", profileId: state.activeProfileId, name }, creating ? "" : "Profile renamed");
    });
    events.listen(createProfile, "click", () => {
      if (busy || state?.busy) return;
      creating = true;
      nameField.input.value = "";
      update();
      setMessage();
      nameField.input.focus({ preventScroll: true });
    });
    function cancelCreation() {
      creating = false;
      nameField.input.value = renderedName;
      update();
      setMessage();
      createProfile.focus({ preventScroll: true });
    }
    events.listen(cancel, "click", cancelCreation);
    events.listen(remove, "click", () => {
      void run({ type: "delete-profile", profileId: state.activeProfileId });
    });
    events.listen(autoStart.input, "change", () => {
      if (busy || state?.busy) { update(); return; }
      void run({ type: "set-auto-start", enabled: autoStart.input.checked });
    });
    events.listen(shortcut, "click", async () => {
      if (busy || state?.busy) return;
      try {
        const result = await chrome.runtime.sendMessage({ type: "open-shortcut-settings" });
        if (!result?.ok) throw new Error();
      } catch {
        if (!destroyed) setMessage(t("Could not open Chrome shortcut settings."), true);
      }
    });
    async function loadShortcuts() {
      try {
        const response = await chrome.runtime.sendMessage({ type: "get-profile-shortcuts" });
        shortcuts = response?.shortcuts ?? [];
      } catch { shortcuts = []; }
      update();
    }
    if (profileRow) void loadShortcuts();
    events.listen(document, "visibilitychange", () => {
      if (!document.hidden && profileRow && view === "profiles" && shortcuts !== null) void loadShortcuts();
    });
    settings = globalThis.StreamCropSettings.create({
      elements: { settingsTitle, autoClaim: autoClaim.input, autoClaimLabel: autoClaim.caption,
        autoClaimStatus, retrySettings, dataTitle, summary, deleteAll, retry, confirmPanel,
        confirmTitle, confirmDescription, cancelDelete, acceptDelete },
      t, onUpdate
    });
    update();
    show(initialView);

    function escape() {
      if (view === "settings" && !confirmPanel.hidden) {
        settings.cancelConfirmation();
        return true;
      }
      if (view === "profiles" && creating) {
        if (!busy) cancelCreation();
        return true;
      }
      if (!view) return false;
      show("", { focus: true });
      return true;
    }
    return {
      update, show, escape,
      dismiss() { settings.cancelConfirmation({ restoreFocus: false, preserveView: true }); },
      get view() { return view; },
      destroy() { destroyed = true; settings.destroy(); events.clear(); }
    };
  }
  globalThis.StreamCropControlMenu = Object.freeze({ create });
})();
