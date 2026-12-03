(() => {
  if (globalThis.StreamCropPopupMenu) return;

  const core = globalThis.StreamCropCore;
  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const SHORTCUT_SETTINGS_URL = "chrome://extensions/shortcuts";
  const DEFAULT_ACTION_SHORTCUT = "Alt+Shift+F";
  const PROFILE_SHORTCUT_COMMAND = /^activate-profile-(\d+)$/;
  const THUMBNAIL_CORNER_ICONS = Object.freeze({
    "bottom-right": "cornerBottomRight",
    "bottom-left": "cornerBottomLeft",
    "top-left": "cornerTopLeft",
    "top-right": "cornerTopRight"
  });
  const THUMBNAIL_CORNER_LABELS = Object.freeze({
    "bottom-right": "bottom right corner",
    "bottom-left": "bottom left corner",
    "top-left": "top left corner",
    "top-right": "top right corner"
  });
  const THUMBNAIL_SIZE_SUMMARIES = Object.freeze({
    small: "Small · {corner}", medium: "Medium · {corner}", large: "Large · {corner}"
  });
  const THUMBNAILS = Object.freeze([
    { key: "thumbnail", letter: "A", name: "Thumbnail A",
      cropLabel: "Crop thumbnail A", resetLabel: "Remove the crop from thumbnail A" },
    { key: "secondaryThumbnail", letter: "B", name: "Thumbnail B",
      cropLabel: "Crop thumbnail B", resetLabel: "Remove the crop from thumbnail B" }
  ]);

  function create({ container, heading, context, mark, t, ui, send }) {
    const { setButtonContent } = ui;
    let state = null;
    let view = "home";
    let creating = false;
    let pending = false;
    let shortcuts = null;
    let actionShortcut;
    let renderedChannel;
    let renderedProfileId = "";
    let renderedName = "";
    let volumeDragging = false;
    let shown = false;
    let announcedFeedbackId = 0;

    function element(tag, className = "", text = "") {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    }

    function createButton(label, icon, { kind = "secondary", ...options } = {}) {
      const button = ui.createButton(label, icon, { kind, ...options });
      button.classList.add("button", kind);
      return button;
    }

    function createCheckbox(text) {
      const label = element("label", "menu-check");
      const input = document.createElement("input");
      input.type = "checkbox";
      label.append(input, element("span", "", text));
      return { label, input };
    }

    function createUndoRing() {
      const svg = document.createElementNS(SVG_NAMESPACE, "svg");
      svg.classList.add("menu-undo-ring");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      const track = document.createElementNS(SVG_NAMESPACE, "rect");
      track.classList.add("menu-undo-ring-track");
      const progress = document.createElementNS(SVG_NAMESPACE, "rect");
      progress.classList.add("menu-undo-ring-progress");
      progress.setAttribute("pathLength", "100");
      svg.append(track, progress);
      return svg;
    }

    function isBlocked(control) {
      return control.getAttribute("aria-disabled") === "true";
    }

    function setControlState(control, { unavailable = false, busy = false } = {}) {
      control.disabled = unavailable || (busy && document.activeElement !== control);
      control.toggleAttribute("data-unavailable", unavailable);
      if (unavailable || busy) control.setAttribute("aria-disabled", "true");
      else control.removeAttribute("aria-disabled");
    }

    function onActivate(control, handler) {
      control.addEventListener("click", (event) => {
        if (isBlocked(control)) {
          event.preventDefault();
          return;
        }
        handler(event);
      });
    }

    async function run(command, payload = {}) {
      if (pending) return null;
      pending = true;
      render();
      try {
        return await send(command, payload);
      } finally {
        pending = false;
        render();
      }
    }

    function createProfileSwitcher(name) {
      const group = element("div", "menu-profiles");
      group.dataset.menu = `${name}-profile-switcher`;
      group.setAttribute("role", "radiogroup");
      group.setAttribute("aria-label", t("Profile"));
      let signature = "";
      group.addEventListener("change", (event) => {
        const choice = event.target;
        if (!(choice instanceof HTMLInputElement)) return;
        if (isBlocked(choice)) {
          render();
          return;
        }
        void run("select-profile", { profileId: choice.value });
      });
      return {
        element: group,
        render(profiles, controlState) {
          const next = JSON.stringify(profiles.profiles.map((profile) => [profile.id, profile.name]));
          if (next !== signature) {
            signature = next;
            group.replaceChildren(...profiles.profiles.map((profile) => {
              const option = element("label", "menu-profile");
              option.title = profile.name;
              const choice = document.createElement("input");
              choice.type = "radio";
              choice.name = `${name}-profile`;
              choice.value = profile.id;
              option.append(choice, element("span", "", profile.name));
              return option;
            }));
          }
          for (const choice of group.querySelectorAll("input")) {
            choice.checked = choice.value === profiles.activeProfileId;
            setControlState(choice, controlState);
          }
        }
      };
    }

    const back = createButton("Back to menu", "left", { kind: "tertiary", iconOnly: true });
    back.dataset.menu = "back";
    back.hidden = true;
    mark.before(back);

    const notice = element("p", "menu-notice", t("Waiting for the Twitch video to reconnect…"));
    notice.setAttribute("role", "status");
    notice.hidden = true;

    const homeSwitcher = createProfileSwitcher("home");
    const stream = element("div", "menu-stream");
    stream.setAttribute("role", "group");
    stream.setAttribute("aria-label", t("Stream"));
    const playPause = createButton("Play", "play", { iconOnly: true, iconVariants: ["play", "pause"] });
    playPause.dataset.menu = "play-pause";
    const mute = createButton("Mute", "volume", { iconOnly: true, iconVariants: ["volume", "muted"] });
    mute.dataset.menu = "mute";
    const volumeLabel = element("label", "menu-volume");
    const volumeInput = document.createElement("input");
    volumeInput.type = "range";
    volumeInput.min = "0";
    volumeInput.max = "1";
    volumeInput.step = "0.05";
    volumeInput.id = "menu-volume";
    volumeInput.dataset.menu = "volume";
    const volumeValue = document.createElement("output");
    volumeValue.setAttribute("for", volumeInput.id);
    volumeLabel.htmlFor = volumeInput.id;
    volumeLabel.append(element("span", "visually-hidden", t("Volume")), volumeInput, volumeValue);
    stream.append(playPause, mute, volumeLabel);
    const list = element("div", "menu-list");
    const returnToCrop = createButton("Return to crop", "undo", { kind: "tertiary" });
    returnToCrop.dataset.menu = "return-to-crop";
    const editFrame = createButton("Edit frame", "crop", { kind: "tertiary" });
    editFrame.dataset.menu = "edit-frame";
    const profilesLink = createButton("Profiles", "profiles", { kind: "tertiary" });
    profilesLink.dataset.menu = "profiles-link";
    const activeProfile = element("span", "menu-row-value");
    activeProfile.setAttribute("aria-hidden", "true");
    profilesLink.append(activeProfile);
    const displayLink = createButton("Display", "stream", { kind: "tertiary" });
    displayLink.dataset.menu = "display-link";
    const closeView = createButton("Close enlarged view", "close", { kind: "tertiary" });
    closeView.dataset.menu = "close-view";
    for (const link of [profilesLink, displayLink]) link.dataset.menuLink = "";
    list.append(returnToCrop, editFrame, profilesLink, displayLink);
    const closeList = element("div", "menu-list");
    closeList.append(closeView);

    const profilesSwitcher = createProfileSwitcher("profiles");
    const form = element("form", "menu-form");
    form.noValidate = true;
    const hint = element("p", "menu-hint", t("Name the profile before choosing its crop."));
    const nameRow = element("div", "menu-name-row");
    const nameLabel = element("label", "menu-field");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.id = "menu-profile-name";
    nameInput.name = "profileName";
    nameInput.maxLength = core.MAX_PROFILE_NAME_LENGTH;
    nameInput.autocomplete = "off";
    nameInput.required = true;
    nameInput.dataset.menu = "profile-name";
    nameLabel.htmlFor = nameInput.id;
    nameLabel.append(element("span", "", t("Name")), nameInput);
    const save = createButton("Save", "check", { kind: "primary", type: "submit" });
    save.dataset.menu = "save-profile";
    nameRow.append(nameLabel, save);
    const message = element("output", "menu-message");
    message.id = "menu-profile-message";
    message.dataset.menu = "profile-message";
    message.setAttribute("aria-live", "polite");
    nameInput.setAttribute("aria-describedby", message.id);
    const actions = element("div", "menu-actions");
    const createProfile = createButton("New profile", "plus");
    createProfile.dataset.menu = "new-profile";
    const remove = createButton("Delete profile", "trash", { kind: "danger" });
    remove.dataset.menu = "delete-profile";
    const cancel = createButton("Cancel", "close");
    cancel.dataset.menu = "cancel-profile";
    actions.append(createProfile, remove, cancel);
    form.append(hint, nameRow, message, actions);
    const shortcut = createButton("Keyboard shortcut", "keyboard");
    shortcut.dataset.menu = "profile-shortcut";
    const autoStart = createCheckbox(t("Open automatically"));
    autoStart.input.dataset.menu = "auto-start";

    const expandWindow = createCheckbox(t("Use the entire window"));
    expandWindow.input.dataset.menu = "expand-window";
    const expandHint = element("p", "menu-hint", t("The enlarged view fills the page, covering chat."));
    expandHint.id = "menu-expand-hint";
    expandWindow.input.setAttribute("aria-describedby", expandHint.id);
    const thumbnailsGroup = element("fieldset", "menu-thumbnails");
    const thumbnailsHint = element("p", "menu-hint",
      t("You can hide a thumbnail without losing its settings."));
    thumbnailsHint.id = "menu-thumbnails-hint";
    thumbnailsGroup.append(element("legend", "", t("Thumbnails")), thumbnailsHint);
    const thumbnailRows = THUMBNAILS.map(({ key, letter, name, cropLabel, resetLabel }) => {
      const row = element("div", "menu-thumbnail");
      row.dataset.target = key;
      const toggle = createCheckbox(t(name));
      toggle.input.dataset.menu = "thumbnail-toggle";
      toggle.input.setAttribute("aria-label", t("Show thumbnail {letter}", { letter }));
      const tools = element("div", "menu-thumbnail-tools");
      tools.setAttribute("role", "group");
      tools.setAttribute("aria-label", t(name));
      const iconAction = { kind: "tertiary", iconOnly: true };
      const edit = createButton(cropLabel, "crop", iconAction);
      edit.dataset.menu = "crop-thumbnail";
      const reset = createButton(resetLabel, "refresh",
        { ...iconAction, iconVariants: ["refresh", "undo"] });
      reset.dataset.menu = "reset-thumbnail-crop";
      reset.append(createUndoRing());
      const position = createButton(name, "cornerBottomRight",
        { ...iconAction, iconVariants: Object.values(THUMBNAIL_CORNER_ICONS) });
      position.dataset.menu = "move-thumbnail";
      const size = createButton(name, "thumbnailSize", iconAction);
      size.dataset.menu = "resize-thumbnail";
      const summary = element("p", "menu-thumbnail-summary");
      summary.id = `menu-${key}-summary`;
      toggle.input.setAttribute("aria-describedby", `${summary.id} ${thumbnailsHint.id}`);
      tools.append(edit, reset, position, size);
      row.append(toggle.label, tools, summary);
      thumbnailsGroup.append(row);
      const entry = {
        key, letter, resetLabel, toggle: toggle.input, edit, reset, undoId: 0, roleGuardUntil: 0,
        position, size, summary
      };
      toggle.input.addEventListener("change", () => {
        void run(toggle.input.checked ? "show-thumbnail" : "hide-thumbnail", { target: key });
      });
      for (const action of [edit, position, size]) {
        onActivate(action, () => { void run(action.dataset.menu, { target: key }); });
      }
      onActivate(reset, (event) => {
        if (event.detail > 1 || performance.now() < entry.roleGuardUntil) return;
        if (reset.dataset.undo === "true") void send("feedback-action");
        else void run("reset-thumbnail-crop", { target: key });
      });
      return entry;
    });

    const emptyText = element("p", "menu-empty-text", t("Select an area of the stream to enlarge."));
    const selectFrame = createButton("Select frame", "crop", { kind: "primary" });
    selectFrame.dataset.menu = "select-frame";
    const shortcutHint = element("p", "menu-shortcut");
    const shortcutLabel = element("span");
    const shortcutKey = element("kbd");
    shortcutHint.append(shortcutLabel, shortcutKey);
    shortcutHint.hidden = true;

    const feedback = element("div", "menu-feedback");
    feedback.dataset.menu = "feedback";
    feedback.hidden = true;
    const feedbackMessage = element("span", "menu-feedback-message");
    const feedbackAction = createButton("Dismiss", "close", { kind: "tertiary", iconOnly: true });
    feedbackAction.dataset.menu = "feedback-action";
    feedback.append(feedbackMessage, feedbackAction);
    const liveStatus = element("span", "visually-hidden");
    liveStatus.dataset.menu = "live-status";
    liveStatus.setAttribute("role", "status");
    liveStatus.setAttribute("aria-live", "polite");
    liveStatus.setAttribute("aria-atomic", "true");

    const views = {
      home: element("div", "menu-view"),
      profiles: element("div", "menu-view"),
      display: element("div", "menu-view"),
      empty: element("div", "menu-view")
    };
    const links = { profiles: profilesLink, display: displayLink };
    views.home.append(homeSwitcher.element, stream, list, closeList);
    views.profiles.append(profilesSwitcher.element, form, shortcut, autoStart.label);
    views.display.append(expandWindow.label, expandHint, thumbnailsGroup);
    views.empty.append(emptyText, selectFrame, shortcutHint);
    for (const [key, node] of Object.entries(views)) {
      node.dataset.view = key;
      node.hidden = true;
    }
    container.append(notice, ...Object.values(views), feedback, liveStatus);

    function setMessage(text = "", error = false) {
      message.textContent = text;
      message.dataset.tone = error ? "error" : "neutral";
      if (!error) nameInput.removeAttribute("aria-invalid");
    }

    function getActiveProfile() {
      const { profiles } = state;
      return profiles.profiles.find(({ id }) => id === profiles.activeProfileId) ?? profiles.profiles[0];
    }

    function show(next, { focus = false } = {}) {
      const previous = view;
      if (next === previous) return;
      view = next;
      container.dataset.direction = next === "home" ? "back" : "forward";
      if (creating) {
        creating = false;
        nameInput.value = renderedName;
        setMessage();
      }
      if ((next === "display") !== (previous === "display")) {
        void send("mark-thumbnails", { visible: next === "display" });
      }
      render();
      if (focus) (next === "home" ? links[previous] : back).focus({ preventScroll: true });
    }

    function cancelCreation() {
      creating = false;
      nameInput.value = renderedName;
      setMessage();
      render();
      createProfile.focus({ preventScroll: true });
    }

    async function loadShortcuts() {
      try {
        const commands = await chrome.commands.getAll();
        shortcuts = commands.flatMap(({ name, shortcut: keys }) => {
          const slot = PROFILE_SHORTCUT_COMMAND.exec(name)?.[1];
          return slot ? [{ shortcutSlot: Number(slot), shortcut: keys ?? "" }] : [];
        });
        actionShortcut = commands.find(({ name }) => name === "_execute_action")?.shortcut ?? "";
      } catch {
        shortcuts = [];
        actionShortcut = null;
      }
      render();
    }

    async function runProfileCommand(command, payload) {
      const result = await run(command, payload);
      if (!result || result.ok || !state || state.view !== "crop") return;
      const { reason } = result;
      if (reason === "storage" && state.feedback?.tone === "error") return;
      setMessage(reason === "duplicate-name" ? t("That profile name is already in use.")
        : reason === "empty-name" ? t("Enter a profile name.")
          : t("Could not update the profiles."), true);
    }

    function renderHome(controlState) {
      const { profiles, stream: playback } = state;
      returnToCrop.hidden = !state.manualStream;
      const switchable = profiles.profiles.length > 1;
      homeSwitcher.element.hidden = !switchable;
      homeSwitcher.render(profiles, controlState);
      const active = getActiveProfile();
      activeProfile.textContent = switchable ? "" : active.name;
      profilesLink.setAttribute("aria-label", `${t("Profiles")}: ${active.name}`);

      const { paused, muted } = playback;
      const percent = Math.round(playback.volume * 100);
      setButtonContent(playPause, t(paused ? "Play" : "Pause"), paused ? "play" : "pause",
        { iconOnly: true });
      playPause.setAttribute("aria-label", t(paused ? "Play stream" : "Pause stream"));
      setButtonContent(mute, t(muted ? "Unmute" : "Mute"), muted ? "muted" : "volume",
        { iconOnly: true });
      mute.setAttribute("aria-label", t(muted ? "Unmute stream" : "Mute stream"));
      if (!volumeDragging) volumeInput.value = String(playback.volume);
      volumeInput.dataset.muted = String(muted);
      volumeInput.setAttribute("aria-valuetext", muted
        ? t("{percent} percent, muted", { percent })
        : t("{percent} percent", { percent }));
      volumeValue.textContent = muted ? t("{percent}% · muted", { percent }) : `${percent}%`;
      for (const control of [playPause, mute, volumeInput]) {
        setControlState(control, { unavailable: controlState.unavailable });
      }
      for (const control of [returnToCrop, editFrame, profilesLink, displayLink]) {
        setControlState(control, controlState);
      }
      setControlState(closeView, { busy: pending });
    }

    function isProfileNameUnchanged() {
      return !creating && core.normalizeProfileName(nameInput.value, "") === renderedName;
    }

    function updateSaveState(controlState = state
      ? { unavailable: state.suspended, busy: pending || state.busy }
      : { unavailable: true, busy: false }) {
      setControlState(save, { ...controlState, busy: controlState.busy || isProfileNameUnchanged() });
    }

    function renderProfiles(controlState) {
      const { profiles } = state;
      const active = getActiveProfile();
      if (state.channel !== renderedChannel || active.id !== renderedProfileId) {
        creating = false;
        nameInput.value = active.name;
        setMessage();
      } else if (!creating && nameInput.value === renderedName) {
        nameInput.value = active.name;
      }
      renderedChannel = state.channel;
      renderedProfileId = active.id;
      renderedName = active.name;
      profilesSwitcher.element.hidden = creating || profiles.profiles.length <= 1;
      profilesSwitcher.render(profiles, controlState);
      hint.hidden = !creating;
      setButtonContent(save, t(creating ? "Create" : "Save"), "check");
      createProfile.hidden = creating || profiles.profiles.length >= profiles.limit;
      remove.hidden = creating || profiles.profiles.length <= 1;
      cancel.hidden = !creating;
      actions.hidden = createProfile.hidden && remove.hidden && cancel.hidden;
      shortcut.hidden = creating;
      autoStart.label.hidden = creating;
      autoStart.input.checked = profiles.autoStart === true;
      const keys = shortcuts?.find(({ shortcutSlot }) => shortcutSlot === active.shortcutSlot)?.shortcut;
      const shortcutText = shortcuts === null ? t("Checking shortcut…") : keys || t("Not assigned");
      setButtonContent(shortcut,
        `${t("Shortcut {number}", { number: active.shortcutSlot })}: ${shortcutText}`, "keyboard");
      shortcut.setAttribute("aria-label", t("Change shortcut {number} ({shortcut}) in Chrome.", {
        number: active.shortcutSlot, shortcut: shortcutText
      }));
      shortcut.title = shortcut.getAttribute("aria-label");
      for (const control of [nameInput, createProfile, remove, cancel, shortcut, autoStart.input]) {
        setControlState(control, controlState);
      }
      updateSaveState(controlState);
    }

    function renderDisplay(controlState) {
      expandWindow.input.checked = state.viewMode === "fullscreen";
      setControlState(expandWindow.input, controlState);
      for (const row of thumbnailRows) {
        const item = state.thumbnails.find(({ key }) => key === row.key);
        if (!item) continue;
        const hidden = { ...controlState, unavailable: controlState.unavailable || !item.enabled };
        const undo = state.feedback?.target === row.key ? state.feedback : null;
        const resetHadFocus = document.activeElement === row.reset;
        row.toggle.checked = item.enabled;
        setControlState(row.toggle, controlState);
        for (const action of [row.edit, row.position, row.size]) setControlState(action, hidden);
        setControlState(row.reset, undo ? hidden : { ...hidden, unavailable: hidden.unavailable || !item.cropped });
        const nextUndo = String(Boolean(undo));
        if (row.reset.dataset.undo && row.reset.dataset.undo !== nextUndo) {
          row.roleGuardUntil = performance.now() + 400;
        }
        row.reset.dataset.undo = nextUndo;
        if (undo) {
          setButtonContent(row.reset, undo.action.label, undo.action.icon, { iconOnly: true });
          if (row.undoId !== undo.id) {
            row.undoId = undo.id;
            const elapsed = Math.max(0, undo.duration - (undo.expiresAt - Date.now()));
            row.reset.style.setProperty("--sc-undo-duration", `${undo.duration}ms`);
            row.reset.style.setProperty("--sc-undo-delay", `-${elapsed}ms`);
          }
        } else {
          row.undoId = 0;
          setButtonContent(row.reset, t(row.resetLabel), "refresh", { iconOnly: true });
          if (resetHadFocus && row.reset.disabled) {
            const fallback = !row.edit.disabled ? row.edit : row.toggle;
            if (!fallback.disabled) fallback.focus({ preventScroll: true });
          }
        }
        setButtonContent(row.position, t("Move thumbnail {letter} from the {corner} to the {next}.", {
          letter: row.letter,
          corner: t(THUMBNAIL_CORNER_LABELS[item.corner]),
          next: t(THUMBNAIL_CORNER_LABELS[item.nextCorner])
        }), THUMBNAIL_CORNER_ICONS[item.corner], { iconOnly: true });
        setButtonContent(row.size, t("Change the size of thumbnail {letter} from {size} to {next}.", {
          letter: row.letter,
          size: t(item.size),
          next: t(core.getNextThumbnailSize(item.size))
        }), "thumbnailSize", { iconOnly: true });
        row.summary.textContent = t(THUMBNAIL_SIZE_SUMMARIES[item.size], {
          corner: t(THUMBNAIL_CORNER_LABELS[item.corner])
        });
      }
    }

    function renderFeedback() {
      const current = state.view === "crop" ? state.feedback : null;
      const inline = Boolean(current?.target);
      if (inline) {
        if (announcedFeedbackId !== current.id) {
          announcedFeedbackId = current.id;
          if (shown) liveStatus.textContent = current.message;
        }
      } else if (announcedFeedbackId) {
        announcedFeedbackId = 0;
        liveStatus.textContent = "";
      }
      const bar = inline ? null : current;
      feedback.hidden = !bar;
      if (!bar) {
        feedbackMessage.textContent = "";
        return;
      }
      feedback.dataset.tone = bar.tone;
      feedbackMessage.setAttribute("role", bar.tone === "error" ? "alert" : "status");
      if (feedbackMessage.textContent !== bar.message) feedbackMessage.textContent = bar.message;
      feedbackAction.hidden = !bar.action;
      if (bar.action) {
        setButtonContent(feedbackAction, bar.action.label, bar.action.icon,
          { iconOnly: bar.action.icon === "close" });
      }
    }

    function renderEmpty() {
      setControlState(selectFrame, { busy: pending });
      if (actionShortcut === undefined) return;
      const keys = actionShortcut ?? DEFAULT_ACTION_SHORTCUT;
      shortcutLabel.textContent = actionShortcut === null ? t("Default menu shortcut:")
        : keys ? t("Open menu:") : t("Menu shortcut: Not assigned");
      shortcutKey.textContent = keys;
      shortcutKey.hidden = !keys;
      shortcutHint.hidden = false;
    }

    function render() {
      if (!state) return;
      const feedbackHadFocus = document.activeElement === feedbackAction;
      const current = state.view === "empty" ? "empty" : view;
      for (const [key, node] of Object.entries(views)) node.hidden = key !== current;
      container.dataset.view = current;
      back.hidden = current === "empty" || current === "home";
      mark.hidden = !back.hidden;
      heading.textContent = current === "profiles" ? t("Profiles")
        : current === "display" ? t("Display") : t("Reframe");
      context.textContent = current === "profiles"
        ? t("{total} of {count}", { total: state.profiles.profiles.length, count: state.profiles.limit })
        : state.channel ?? "";
      if (current === "empty") {
        notice.hidden = true;
        container.setAttribute("aria-busy", String(pending));
        renderEmpty();
      } else {
        const controlState = { unavailable: state.suspended, busy: pending || state.busy };
        notice.hidden = !state.suspended;
        container.setAttribute("aria-busy", String(controlState.busy));
        renderHome(controlState);
        renderProfiles(controlState);
        renderDisplay(controlState);
      }
      renderFeedback();
      if (feedbackHadFocus && (feedback.hidden || feedbackAction.hidden)) {
        const controls = current === "empty" ? [selectFrame]
          : current === "home" ? [profilesLink, closeView, playPause] : [back];
        controls.find((control) => !control.disabled && !isBlocked(control))
          ?.focus({ preventScroll: true });
      }
    }

    onActivate(back, () => show("home", { focus: true }));
    onActivate(profilesLink, () => show("profiles", { focus: true }));
    onActivate(displayLink, () => show("display", { focus: true }));
    onActivate(returnToCrop, async () => {
      const hadFocus = document.activeElement === returnToCrop;
      await run("return-to-crop");
      if (hadFocus && returnToCrop.hidden && document.activeElement === document.body) {
        editFrame.focus({ preventScroll: true });
      }
    });
    onActivate(editFrame, () => { void run("edit-frame"); });
    onActivate(closeView, () => { void run("close"); });
    onActivate(playPause, () => { void send("toggle-playback"); });
    onActivate(mute, () => { void send("toggle-mute"); });
    onActivate(feedbackAction, () => { void send("feedback-action"); });
    onActivate(selectFrame, () => { void run("select-frame"); });
    volumeInput.addEventListener("input", () => {
      void send("set-volume", { value: volumeInput.valueAsNumber });
    });
    volumeInput.addEventListener("pointerdown", () => { volumeDragging = true; });
    for (const eventName of ["pointerup", "pointercancel", "blur"]) {
      volumeInput.addEventListener(eventName, () => { volumeDragging = false; });
    }
    nameInput.addEventListener("input", () => {
      setMessage();
      updateSaveState();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (isBlocked(save)) return;
      const name = core.normalizeProfileName(nameInput.value, "");
      const activeId = state.profiles.activeProfileId;
      const duplicate = state.profiles.profiles.some((profile) => (
        profile.name.toLocaleLowerCase("en") === name.toLocaleLowerCase("en")
        && (creating || profile.id !== activeId)
      ));
      if (!name || duplicate) {
        nameInput.setAttribute("aria-invalid", "true");
        setMessage(t(duplicate ? "That profile name is already in use." : "Enter a profile name."), true);
        nameInput.focus();
        return;
      }
      nameInput.value = name;
      void runProfileCommand(creating ? "create-profile" : "rename-profile",
        creating ? { name } : { profileId: activeId, name });
    });
    save.addEventListener("blur", () => updateSaveState());
    onActivate(createProfile, () => {
      creating = true;
      nameInput.value = "";
      setMessage();
      render();
      nameInput.focus({ preventScroll: true });
    });
    onActivate(cancel, cancelCreation);
    onActivate(remove, async () => {
      const hadFocus = document.activeElement === remove;
      await runProfileCommand("delete-profile", { profileId: state.profiles.activeProfileId });
      if (hadFocus && remove.hidden && document.activeElement === document.body) {
        const target = !feedback.hidden && !feedbackAction.hidden ? feedbackAction
          : !createProfile.hidden ? createProfile : nameInput;
        target.focus({ preventScroll: true });
      }
    });
    autoStart.input.addEventListener("change", () => {
      void runProfileCommand("set-auto-start", { enabled: autoStart.input.checked });
    });
    expandWindow.input.addEventListener("change", () => {
      void run("set-view-mode", { viewMode: expandWindow.input.checked ? "fullscreen" : "player" });
    });
    for (const input of [autoStart.input, expandWindow.input, ...thumbnailRows.map(({ toggle }) => toggle)]) {
      input.addEventListener("click", (event) => {
        if (isBlocked(input)) event.preventDefault();
      });
    }
    onActivate(shortcut, async () => {
      try {
        await chrome.tabs.create({ url: SHORTCUT_SETTINGS_URL });
      } catch {
        setMessage(t("Could not open Chrome shortcut settings."), true);
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || container.hidden || state?.view !== "crop") return;
      if (view === "profiles" && creating) {
        event.preventDefault();
        if (!pending) cancelCreation();
      } else if (view !== "home") {
        event.preventDefault();
        show("home", { focus: true });
      }
    });
    void loadShortcuts();

    return {
      setState(next) {
        state = next;
        if (next.view === "empty") {
          view = "home";
          creating = false;
        }
        render();
        if (!shown && next.view === "empty") selectFrame.focus({ preventScroll: true });
        shown = true;
      },
      hide() {
        shown = false;
        back.hidden = true;
        mark.hidden = false;
        heading.textContent = t("Reframe");
        context.textContent = "";
      }
    };
  }

  globalThis.StreamCropPopupMenu = Object.freeze({ create });
})();
