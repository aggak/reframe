(() => {
  if (globalThis.StreamCropPopupMenu) return;

  const core = globalThis.StreamCropCore;
  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const SHORTCUT_SETTINGS_URL = "chrome://extensions/shortcuts";
  const DEFAULT_ACTION_SHORTCUT = "Alt+Shift+F";
  const PROFILE_SHORTCUT_COMMAND = /^activate-profile-(\d+)$/;
  const TRAILING_NUMBER_PATTERN = /^(.*\S)(\s+#?\d{1,4})$/;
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

  function create({ container, heading, context, mark, t, ui, send, onRender = () => {}, onClose = () => {} }) {
    const { setButtonContent } = ui;
    const parameters = new URLSearchParams(location.search);
    const embedded = parameters.get("embedded") === "1";
    let keyboardFocus = parameters.get("keyboard") === "1";

    function focusOptions() {
      return embedded ? { preventScroll: true, focusVisible: keyboardFocus } : { preventScroll: true };
    }

    if (embedded) {
      document.addEventListener("keydown", (event) => {
        if (!event.metaKey && !event.altKey && !event.ctrlKey) keyboardFocus = true;
      }, true);
      document.addEventListener("pointerdown", () => { keyboardFocus = false; }, true);
    }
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
    let choiceFocusLost = false;
    let closeAfterStart = false;
    let announcedFeedbackId = 0;
    const undoStates = new WeakMap();
    const activationOrigins = new WeakMap();

    function element(tag, className = "", text = "") {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    }

    function setSplitName(node, name) {
      const match = TRAILING_NUMBER_PATTERN.exec(name);
      if (!match) {
        node.classList.remove("menu-name-split");
        node.textContent = name;
        return;
      }
      node.classList.add("menu-name-split");
      node.replaceChildren(
        element("span", "menu-name-start", match[1]),
        element("span", "menu-name-suffix", match[2])
      );
    }

    function isTextTruncated(node) {
      const start = node.querySelector(".menu-name-start");
      return node.scrollWidth > node.clientWidth
        || (start ? start.scrollWidth > start.clientWidth : false);
    }

    function createButton(label, icon, { kind = "secondary", ...options } = {}) {
      const button = ui.createButton(label, icon, { kind, ...options });
      button.classList.add("button", kind);
      return button;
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

    function setUndo(control, undo) {
      const previous = undoStates.get(control);
      const changedRole = previous && Boolean(previous.id) !== Boolean(undo);
      undoStates.set(control, {
        id: undo?.id ?? 0,
        guardUntil: changedRole ? performance.now() + 400 : previous?.guardUntil ?? 0,
        guardMode: changedRole ? activationOrigins.get(control) : previous?.guardMode
      });
      control.dataset.undo = String(Boolean(undo));
      if (!undo || previous?.id === undo.id) return;
      if (previous?.id) control.querySelector(".menu-undo-ring").replaceWith(createUndoRing());
      const elapsed = Math.max(0, undo.duration - (undo.expiresAt - Date.now()));
      control.style.setProperty("--sc-undo-duration", `${undo.duration}ms`);
      control.style.setProperty("--sc-undo-delay", `-${elapsed}ms`);
    }

    function isRepeatedActivation(control, event) {
      const state = undoStates.get(control);
      const withinGuard = performance.now() < (state?.guardUntil ?? 0);
      return event.detail > 1 || (withinGuard && (
        (state?.guardMode === "keyboard" && event.detail === 0)
        || (state?.guardMode === "pointer" && event.detail > 0)
      ));
    }

    function clearOtherActivationGuards(event) {
      for (const control of [remove, thumbnail.reset]) {
        if (event.target === control || control.contains(event.target)) continue;
        const state = undoStates.get(control);
        if (state?.guardUntil) undoStates.set(control, { ...state, guardUntil: 0, guardMode: null });
      }
    }

    function isBlocked(control) {
      return control.getAttribute("aria-disabled") === "true";
    }


    function createToggleIcon(iconName, iconVariants = []) {
      const slot = element("span", "menu-toggle-icon");
      slot.dataset.streamCropIconSlot = "";
      slot.setAttribute("aria-hidden", "true");
      const icons = new Map();
      for (const name of new Set([iconName, ...iconVariants])) {
        const icon = globalThis.StreamCropUI.createIcon(name);
        icon.dataset.streamCropIconActive = String(name === iconName);
        icons.set(name, icon);
        slot.append(icon);
      }
      if (icons.size > 1) slot.dataset.streamCropIconSwap = "";
      return {
        slot,
        setIcon(nextName) {
          for (const [name, icon] of icons) {
            icon.dataset.streamCropIconActive = String(name === nextName);
          }
        }
      };
    }

    function createSwitchRow(text, iconName, { description = "", descriptionId = "", labelId = "", iconVariants = [] } = {}) {
      const label = element("label", "menu-toggle");
      const icon = createToggleIcon(iconName, iconVariants);
      const copy = element("span", "menu-toggle-copy");
      const title = element("span", "menu-toggle-label", text);
      if (labelId) title.id = labelId;
      copy.append(title);
      let hintNode = null;
      if (description) {
        hintNode = element("span", "menu-hint menu-toggle-description", description);
        if (descriptionId) hintNode.id = descriptionId;
        copy.append(hintNode);
      }
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "menu-switch";
      input.setAttribute("role", "switch");
      if (labelId) input.setAttribute("aria-labelledby", labelId);
      if (descriptionId) input.setAttribute("aria-describedby", descriptionId);
      label.append(icon.slot, copy, input);
      return { label, input, icon, hint: hintNode };
    }

    function createThumbnailRow() {
      const row = element("div", "menu-thumbnail");
      const defaultCornerIcon = THUMBNAIL_CORNER_ICONS[core.DEFAULT_THUMBNAIL_CORNER];
      const toggle = createSwitchRow(t("Thumbnail"), defaultCornerIcon, {
        description: t("Available while the crop is active"),
        descriptionId: "menu-thumbnail-availability",
        iconVariants: Object.values(THUMBNAIL_CORNER_ICONS)
      });
      toggle.input.dataset.menu = "thumbnail-toggle";
      toggle.input.setAttribute("aria-label", t("Show thumbnail"));
      const panel = element("div", "menu-thumbnail-panel");
      const tools = element("div", "menu-thumbnail-tools");
      tools.setAttribute("role", "group");
      tools.setAttribute("aria-label", t("Thumbnail"));
      const iconAction = { kind: "tertiary", iconOnly: true };
      const edit = createButton("Crop thumbnail", "crop", iconAction);
      edit.dataset.menu = "crop-thumbnail";
      const reset = createButton("Remove the thumbnail crop", "refresh",
        { ...iconAction, iconVariants: ["refresh", "undo"] });
      reset.dataset.menu = "reset-thumbnail-crop";
      reset.append(createUndoRing());
      const position = createButton("Thumbnail", defaultCornerIcon,
        { ...iconAction, iconVariants: Object.values(THUMBNAIL_CORNER_ICONS) });
      position.dataset.menu = "move-thumbnail";
      const size = createButton("Thumbnail", "thumbnailSize", iconAction);
      size.dataset.menu = "resize-thumbnail";
      const summary = element("p", "menu-thumbnail-summary");
      summary.id = "menu-thumbnail-summary";
      const hint = element("p", "menu-hint", t("You can hide the thumbnail without losing its settings."));
      hint.id = "menu-thumbnail-hint";
      tools.append(edit, reset, position, size);
      panel.append(tools, summary, hint);
      row.append(toggle.label, panel);
      const entry = {
        row,
        toggle: toggle.input,
        availability: toggle.hint,
        icon: toggle.icon,
        panel,
        tools,
        edit,
        reset,
        position,
        size,
        summary,
        hint
      };
      toggle.input.addEventListener("change", () => {
        void run(toggle.input.checked ? "show-thumbnail" : "hide-thumbnail");
      });
      for (const action of [edit, position, size]) {
        onActivate(action, () => { void run(action.dataset.menu); });
      }
      onActivate(reset, (event) => {
        if (isRepeatedActivation(reset, event)) return;
        activationOrigins.set(reset, event.detail === 0 ? "keyboard" : "pointer");
        if (reset.dataset.undo === "true") void send("feedback-action");
        else void run("reset-thumbnail-crop");
      });
      return entry;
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
        if (choiceFocusLost) restoreChoiceFocus();
      }
    }

    function createProfileSwitcher(name, addButton = null) {
      const choosing = name === "choose";
      const group = element("div", choosing ? "menu-choice-list" : "menu-profiles");
      group.dataset.menu = `${name}-profile-switcher`;
      const options = element("div", "menu-profile-options");
      const radioGroup = choosing ? group : options;
      radioGroup.setAttribute("role", "radiogroup");
      radioGroup.setAttribute("aria-label", t(choosing ? "Enlarge with" : "Profile"));
      group.append(options);
      if (addButton) group.append(addButton);
      let signature = "";
      async function choose(event) {
        const choice = event.target;
        if (!(choice instanceof HTMLInputElement)) return;
        if (isBlocked(choice)) {
          render();
          return;
        }
        if (choosing && embedded) {
          closeAfterStart = true;
          const result = await run("start-profile", { profileId: choice.value });
          if (result?.ok) {
            closeAfterStart = false;
            onClose();
            return;
          }
          closeAfterStart = false;
          if (state?.view === "crop") onClose();
          return;
        }
        void run(choosing ? "start-profile" : "select-profile", { profileId: choice.value });
      }
      if (choosing) {
        let navigating = false;
        options.addEventListener("click", (event) => {
          if (!navigating) choose(event);
        });
        options.addEventListener("keydown", (event) => {
          if (!(event.target instanceof HTMLInputElement)) return;
          if (event.key.startsWith("Arrow")) {
            navigating = true;
            setTimeout(() => { navigating = false; });
            return;
          }
          if (event.key !== " " && event.key !== "Enter") return;
          event.preventDefault();
          if (!event.repeat) choose(event);
        });
      } else {
        options.addEventListener("change", choose);
      }
      return {
        element: group,
        render(profiles, controlState) {
          const next = JSON.stringify(profiles.profiles.map((profile) => [profile.id, profile.name]));
          if (next !== signature) {
            signature = next;
            options.replaceChildren(...profiles.profiles.map((profile) => {
              const option = element("label", "menu-profile");
              const choice = document.createElement("input");
              choice.type = "radio";
              choice.name = `${name}-profile`;
              choice.value = profile.id;
              const text = element("span", "menu-profile-name");
              if (choosing) text.textContent = profile.name;
              else setSplitName(text, profile.name);
              option.append(choice);
              if (choosing) {
                const copy = element("span", "menu-choice-copy");
                const meta = element("span", "menu-choice-meta");
                meta.append(
                  element("span", "menu-choice-last-used menu-choice-badge", t("Last used")),
                  element("kbd", "menu-profile-shortcut menu-choice-badge")
                );
                copy.append(text, meta);
                option.append(createToggleIcon("profiles").slot, copy);
              } else {
                option.append(text);
              }
              option.addEventListener("pointerenter", () => {
                if (isTextTruncated(text)) option.title = profile.name;
                else option.removeAttribute("title");
              });
              return option;
            }));
          }
          for (const choice of options.querySelectorAll("input")) {
            const active = choice.value === profiles.activeProfileId;
            choice.checked = active;
            setControlState(choice, controlState);
            if (!choosing) continue;
            choice.parentElement.dataset.active = String(active);
            const detail = choice.parentElement.querySelector(".menu-profile-shortcut");
            const profile = profiles.profiles.find(({ id }) => id === choice.value);
            detail.textContent = shortcuts?.find(({ shortcutSlot }) => shortcutSlot === profile.shortcutSlot)
              ?.shortcut ?? "";
            detail.hidden = !detail.textContent;
            const lastUsed = choice.parentElement.querySelector(".menu-choice-last-used");
            lastUsed.hidden = !active;
            choice.parentElement.querySelector(".menu-choice-meta").hidden = lastUsed.hidden && detail.hidden;
          }
        }
      };
    }

    const back = createButton("Back to menu", "left", { kind: "tertiary", iconOnly: true });
    back.dataset.menu = "back";
    back.hidden = true;
    mark.before(back);

    const notice = element("p", "menu-notice", t("Waiting for the video to reconnect…"));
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
    volumeInput.step = "0.01";
    volumeInput.id = "menu-volume";
    volumeInput.dataset.menu = "volume";
    const volumeValue = document.createElement("output");
    volumeValue.setAttribute("for", volumeInput.id);
    volumeLabel.htmlFor = volumeInput.id;
    volumeLabel.append(element("span", "visually-hidden", t("Volume")), volumeInput, volumeValue);
    stream.append(playPause, mute, volumeLabel);
    const list = element("div", "menu-list");
    const returnToCrop = createButton("Return to crop", "enlarge", { kind: "tertiary" });
    returnToCrop.dataset.menu = "return-to-crop";
    const editFrame = createButton("Change area", "crop", { kind: "tertiary" });
    editFrame.dataset.menu = "edit-frame";
    const profilesLink = createButton("Profile settings", "profiles", { kind: "tertiary" });
    profilesLink.dataset.menu = "profiles-link";
    const activeProfile = element("span", "menu-row-value");
    activeProfile.setAttribute("aria-hidden", "true");
    profilesLink.append(activeProfile);
    const displayLink = createButton("Display", "fullVideo", { kind: "tertiary" });
    displayLink.dataset.menu = "display-link";
    const closeView = createButton("Close enlarged view", "close", { kind: "tertiary" });
    closeView.dataset.menu = "close-view";
    for (const link of [profilesLink, displayLink]) link.dataset.menuLink = "";
    list.append(returnToCrop, profilesLink, editFrame, displayLink);
    const closeList = element("div", "menu-list");
    closeList.append(closeView);

    const createProfile = createButton("New profile", "plus", { kind: "tertiary", iconOnly: true });
    createProfile.dataset.menu = "new-profile";
    const profilesSwitcher = createProfileSwitcher("profiles", createProfile);
    const form = element("form", "menu-form");
    form.noValidate = true;
    const hint = element("p", "menu-hint", t("Name the profile before choosing its crop."));
    const nameHead = element("div", "menu-name-head");
    const nameLabel = element("label", "", t("Name"));
    const nameField = element("div", "menu-name-field");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.id = "menu-profile-name";
    nameInput.name = "profileName";
    nameInput.maxLength = core.PROFILE_NAME_INPUT_LENGTH;
    nameInput.autocomplete = "off";
    nameInput.required = true;
    nameInput.dataset.menu = "profile-name";
    nameLabel.htmlFor = nameInput.id;
    const remove = createButton("Delete profile", "trash", { kind: "tertiary", iconVariants: ["trash", "undo"] });
    remove.dataset.menu = "delete-profile";
    remove.append(createUndoRing());
    const deleteRow = element("div", "menu-list");
    deleteRow.append(remove);
    const cancel = createButton("Cancel", "close", { kind: "tertiary" });
    cancel.dataset.menu = "cancel-profile";
    nameHead.append(nameLabel, cancel);
    const save = createButton("Save", "check", {
      kind: "tertiary",
      type: "submit",
      iconOnly: true,
      iconVariants: ["check", "crop"]
    });
    save.dataset.menu = "save-profile";
    nameField.append(nameInput, save);
    const message = element("output", "menu-message");
    message.id = "menu-profile-message";
    message.dataset.menu = "profile-message";
    message.setAttribute("aria-live", "polite");
    nameInput.setAttribute("aria-describedby", message.id);
    form.append(hint, nameHead, nameField, message);
    const shortcutLine = element("p", "menu-profile-shortcut-row");
    shortcutLine.dataset.menu = "profile-shortcut";
    const shortcutCopy = element("span", "menu-toggle-copy");
    const shortcutText = element("span", "menu-toggle-label");
    const shortcutDetail = element("span", "menu-hint menu-toggle-description");
    shortcutCopy.append(shortcutText, shortcutDetail);
    const shortcut = element("button", "button tertiary menu-text-action");
    shortcut.type = "button";
    shortcut.dataset.menu = "configure-shortcut";
    shortcutLine.append(createToggleIcon("keyboard").slot, shortcutCopy, shortcut);
    const autoStart = createSwitchRow(t("Open automatically"), "enlarge", {
      labelId: "menu-auto-start-label",
      description: t("Opens this channel already enlarged"),
      descriptionId: "menu-auto-start-hint"
    });
    autoStart.input.dataset.menu = "auto-start";
    const autoStartRow = element("div", "menu-profile-auto-start");
    autoStartRow.append(autoStart.label);

    const expandWindow = createSwitchRow(t("Use the entire window"), "fullVideo", {
      labelId: "menu-expand-label",
      description: t("The enlarged view fills the page, covering chat."),
      descriptionId: "menu-expand-hint"
    });
    expandWindow.input.dataset.menu = "expand-window";
    const thumbnail = createThumbnailRow();

    const emptyText = element("p", "menu-empty-text", t("Select an area of the stream to enlarge."));
    const selectFrame = createButton("Select frame", "crop", { kind: "primary" });
    selectFrame.dataset.menu = "select-frame";
    const shortcutHint = element("p", "menu-shortcut");
    const shortcutLabel = element("span");
    const shortcutKey = element("kbd");
    shortcutHint.append(shortcutLabel, shortcutKey);
    shortcutHint.hidden = true;

    const choiceHeader = element("div", "menu-choice-header");
    const choiceTitle = element("h2", "", t("Enlarge with"));
    const choiceCount = element("span", "menu-choice-count");
    choiceHeader.append(choiceTitle, choiceCount);
    const choiceSwitcher = createProfileSwitcher("choose");
    const selectNewFrame = createButton("Select new frame", "crop", { kind: "tertiary" });
    selectNewFrame.dataset.menu = "select-new-frame";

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
      empty: element("div", "menu-view"),
      "choose-profile": element("div", "menu-view")
    };
    const links = { profiles: profilesLink, display: displayLink };
    views.home.append(homeSwitcher.element, stream, list, closeList);
    views.profiles.append(profilesSwitcher.element, form, shortcutLine, autoStartRow, deleteRow);
    views.display.append(expandWindow.label, thumbnail.row);
    views.empty.append(emptyText, selectFrame, shortcutHint);
    views["choose-profile"].append(choiceHeader, choiceSwitcher.element, selectNewFrame);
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

    function formatProfileCount(profiles) {
      return t("{total} of {count}", {
        total: profiles.profiles.length,
        count: profiles.limit ?? core.MAX_PROFILES_PER_CHANNEL
      });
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
      render();
      if (focus) (next === "home" ? links[previous] : back).focus(focusOptions());
    }

    function cancelCreation() {
      creating = false;
      nameInput.value = renderedName;
      setMessage();
      render();
      createProfile.focus(focusOptions());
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

    function getDeletionUndo() {
      const current = state.feedback;
      return view === "profiles" && !creating && current?.action?.icon === "undo" && !current.target ? current : null;
    }

    function renderHome(controlState) {
      const { profiles } = state;
      returnToCrop.hidden = !state.manualStream;
      const switchable = profiles.profiles.length > 1;
      homeSwitcher.element.hidden = !switchable;
      homeSwitcher.render(profiles, controlState);
      const active = getActiveProfile();
      if (activeProfile.textContent !== active.name) setSplitName(activeProfile, active.name);
      activeProfile.title = active.name;
      profilesLink.setAttribute("aria-label", `${t("Profile settings")}: ${active.name}`);

      renderPlayback();
      for (const control of [returnToCrop, editFrame, profilesLink, displayLink]) {
        setControlState(control, controlState);
      }
      setControlState(closeView, { busy: pending });
    }

    function renderPlayback() {
      const playback = state.stream;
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
        setControlState(control, { unavailable: state.suspended });
      }
    }

    function isProfileNameUnchanged() {
      return !creating && core.normalizeProfileName(nameInput.value, "") === renderedName;
    }

    function updateSaveState(controlState = state
      ? { unavailable: state.suspended, busy: pending || state.busy }
      : { unavailable: true, busy: false }) {
      const unchanged = isProfileNameUnchanged();
      if (unchanged && document.activeElement === save) {
        nameInput.disabled = false;
        nameInput.focus(focusOptions());
      }
      save.hidden = unchanged;
      setControlState(save, { ...controlState, busy: controlState.busy || unchanged });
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
      profilesSwitcher.element.hidden = creating;
      createProfile.hidden = creating || profiles.profiles.length >= (profiles.limit ?? core.MAX_PROFILES_PER_CHANNEL);
      profilesSwitcher.render(profiles, controlState);
      form.dataset.creating = String(creating);
      hint.hidden = !creating;
      save.classList.toggle("primary", creating);
      save.classList.toggle("tertiary", !creating);
      save.dataset.streamCropButton = creating ? "primary" : "tertiary";
      setButtonContent(save, t(creating ? "Choose area" : "Save"), creating ? "crop" : "check", {
        iconOnly: !creating
      });
      const undo = getDeletionUndo();
      const removeHadFocus = document.activeElement === remove;
      const pending = controlState.busy && !remove.hidden;
      remove.hidden = creating || (profiles.profiles.length <= 1 && !undo && !pending);
      deleteRow.hidden = remove.hidden;
      setUndo(remove, undo);
      setButtonContent(remove, undo?.action.label ?? t("Delete profile"), undo ? "undo" : "trash");
      cancel.hidden = !creating;
      shortcutLine.hidden = creating;
      autoStartRow.hidden = creating;
      autoStart.input.checked = profiles.autoStart === true;
      const number = active.shortcutSlot;
      const keys = shortcuts?.find(({ shortcutSlot }) => shortcutSlot === number)?.shortcut;
      shortcutText.textContent = t("Shortcut {number}", { number });
      shortcutDetail.textContent = shortcuts === null ? t("checking…") : keys || t("Not assigned");
      shortcut.textContent = t(keys ? "Change" : "Set up");
      shortcut.setAttribute("aria-label", keys
        ? t("Change shortcut {number} ({shortcut}) in Chrome.", { number, shortcut: keys })
        : t("Set up shortcut {number} in Chrome.", { number }));
      shortcut.title = shortcut.getAttribute("aria-label");
      updateSaveState(controlState);
      for (const control of [nameInput, createProfile, remove, cancel, shortcut, autoStart.input]) {
        setControlState(control, controlState);
      }
      if (removeHadFocus && remove.hidden && !creating) createProfile.focus(focusOptions());
    }

    function renderDisplay(controlState) {
      expandWindow.input.checked = state.viewMode === "fullscreen";
      setControlState(expandWindow.input, controlState);
      const item = state.thumbnail;
      const streamVisible = Boolean(state.streamVisible);
      const showTools = item.enabled && !streamVisible;
      const unavailable = { ...controlState, unavailable: controlState.unavailable || streamVisible };
      const hidden = { ...unavailable, unavailable: unavailable.unavailable || !showTools };
      const undo = state.feedback?.target === "thumbnail" ? state.feedback : null;
      const resetHadFocus = document.activeElement === thumbnail.reset;
      thumbnail.toggle.checked = item.enabled;
      thumbnail.icon.setIcon(THUMBNAIL_CORNER_ICONS[item.corner] ?? THUMBNAIL_CORNER_ICONS[core.DEFAULT_THUMBNAIL_CORNER]);
      thumbnail.availability.hidden = !streamVisible;
      thumbnail.availability.classList.toggle("menu-toggle-description", streamVisible);
      thumbnail.panel.hidden = !showTools;
      for (const detail of [thumbnail.tools, thumbnail.summary, thumbnail.hint]) detail.hidden = !showTools;
      const describedBy = streamVisible ? "menu-thumbnail-availability"
        : showTools ? "menu-thumbnail-summary menu-thumbnail-hint" : "";
      if (describedBy) thumbnail.toggle.setAttribute("aria-describedby", describedBy);
      else thumbnail.toggle.removeAttribute("aria-describedby");
      setControlState(thumbnail.toggle, unavailable);
      for (const action of [thumbnail.edit, thumbnail.position, thumbnail.size]) setControlState(action, hidden);
      setControlState(thumbnail.reset,
        undo ? hidden : { ...hidden, unavailable: hidden.unavailable || !item.cropped });
      setUndo(thumbnail.reset, undo);
      if (undo) {
        setButtonContent(thumbnail.reset, undo.action.label, undo.action.icon, { iconOnly: true });
      } else {
        setButtonContent(thumbnail.reset, t("Remove the thumbnail crop"), "refresh", { iconOnly: true });
        if (resetHadFocus && thumbnail.reset.disabled) {
          const fallback = !thumbnail.edit.disabled ? thumbnail.edit : thumbnail.toggle;
          if (!fallback.disabled) fallback.focus(focusOptions());
        }
      }
      setButtonContent(thumbnail.position, t("Move the thumbnail from the {corner} to the {next}.", {
        corner: t(THUMBNAIL_CORNER_LABELS[item.corner]),
        next: t(THUMBNAIL_CORNER_LABELS[core.getNextThumbnailCorner(item.corner)])
      }), THUMBNAIL_CORNER_ICONS[item.corner], { iconOnly: true });
      setButtonContent(thumbnail.size, t("Change the thumbnail size from {size} to {next}.", {
        size: t(item.size),
        next: t(core.getNextThumbnailSize(item.size))
      }), "thumbnailSize", { iconOnly: true });
      thumbnail.summary.textContent = t(THUMBNAIL_SIZE_SUMMARIES[item.size], {
        corner: t(THUMBNAIL_CORNER_LABELS[item.corner])
      });
    }

    function renderFeedback() {
      const current = state.view === "crop" ? state.feedback : null;
      const inline = Boolean(current) && (Boolean(current.target) || current === getDeletionUndo()
        || (current.tone === "success" && !current.action));
      if (inline) {
        if (shown && announcedFeedbackId !== current.id) {
          announcedFeedbackId = current.id;
          liveStatus.textContent = current.message;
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
        const iconOnly = bar.action.icon === "close";
        setButtonContent(feedbackAction, bar.action.label, bar.action.icon, { iconOnly });
        feedbackAction.classList.toggle("menu-text-action", !iconOnly);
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

    function renderChoice() {
      choiceCount.textContent = formatProfileCount(state.profiles);
      choiceSwitcher.render(state.profiles, { busy: pending });
      selectNewFrame.hidden = state.canAddProfile !== true;
      selectNewFrame.title = t("Select new frame");
      setControlState(selectNewFrame, { busy: pending });
    }

    function getCurrentView() {
      return state.view === "empty" || state.view === "choose-profile" ? state.view : view;
    }

    function sameMenuSettings(next) {
      if (!shown || choiceFocusLost || state.view !== "crop" || next.view !== "crop") return false;
      const current = state.profiles;
      const incoming = next.profiles;
      return state.channel === next.channel && state.suspended === next.suspended
        && state.busy === next.busy && state.manualStream === next.manualStream
        && state.streamVisible === next.streamVisible
        && state.viewMode === next.viewMode && state.feedback?.id === next.feedback?.id
        && Object.keys(state.thumbnail).every((key) => state.thumbnail[key] === next.thumbnail[key])
        && current.activeProfileId === incoming.activeProfileId && current.autoStart === incoming.autoStart
        && current.limit === incoming.limit && current.profiles.length === incoming.profiles.length
        && current.profiles.every(({ id, name, shortcutSlot }, index) => {
          const profile = incoming.profiles[index];
          return id === profile.id && name === profile.name && shortcutSlot === profile.shortcutSlot;
        });
    }

    function render() {
      if (!state) return;
      const feedbackHadFocus = document.activeElement === feedbackAction;
      const current = getCurrentView();
      for (const [key, node] of Object.entries(views)) node.hidden = key !== current;
      container.dataset.view = current;
      back.hidden = current === "empty" || current === "choose-profile" || current === "home";
      mark.hidden = !back.hidden;
      if (current === "empty" || current === "choose-profile") {
        notice.hidden = true;
        container.setAttribute("aria-busy", String(pending));
        if (current === "empty") renderEmpty();
        else renderChoice();
      } else {
        const controlState = { unavailable: state.suspended, busy: pending || state.busy };
        notice.hidden = !state.suspended;
        container.setAttribute("aria-busy", String(controlState.busy));
        renderHome(controlState);
        renderProfiles(controlState);
        renderDisplay(controlState);
      }
      heading.textContent = current === "profiles" ? (creating ? t("New profile") : getActiveProfile().name)
        : current === "display" ? t("Display") : t("Reframe");
      heading.title = current === "profiles" ? heading.textContent : "";
      context.textContent = current === "profiles" ? formatProfileCount(state.profiles) : state.channel ?? "";
      context.title = context.textContent;
      renderFeedback();
      onRender();
      if (feedbackHadFocus && (feedback.hidden || feedbackAction.hidden)) {
        const controls = current === "empty" ? [selectFrame]
          : current === "choose-profile" ? [choiceSwitcher.element.querySelector("input:checked"), selectNewFrame]
          : current === "home" ? [profilesLink, closeView, playPause] : [back];
        controls.find((control) => control && !control.disabled && !isBlocked(control) && control.checkVisibility())
          ?.focus(focusOptions());
      }
    }

    function focusHome() {
      const checked = homeSwitcher.element.hidden ? null : homeSwitcher.element.querySelector("input:checked");
      [checked, profilesLink, closeView, playPause]
        .find((control) => control && !control.disabled && !isBlocked(control) && control.checkVisibility())
        ?.focus(focusOptions());
    }

    function restoreChoiceFocus() {
      const current = getCurrentView();
      if (current === "empty") {
        selectFrame.focus(focusOptions());
      } else if (current !== "choose-profile") {
        focusHome();
      } else if (!views["choose-profile"].contains(document.activeElement)
        || !document.activeElement.checkVisibility()) {
        [views["choose-profile"].querySelector("input:checked"), selectNewFrame]
          .find((control) => control && !control.disabled && control.checkVisibility())
          ?.focus(focusOptions());
      }
      const active = document.activeElement;
      choiceFocusLost = !container.contains(active) || !active.checkVisibility();
    }

    onActivate(back, () => show("home", { focus: true }));
    onActivate(profilesLink, () => show("profiles", { focus: true }));
    onActivate(displayLink, () => show("display", { focus: true }));
    onActivate(returnToCrop, async () => {
      const hadFocus = document.activeElement === returnToCrop;
      await run("return-to-crop");
      if (hadFocus && returnToCrop.hidden && document.activeElement === document.body) {
        editFrame.focus(focusOptions());
      }
    });
    onActivate(editFrame, () => { void run("edit-frame"); });
    onActivate(closeView, () => { void run("close"); });
    onActivate(playPause, () => { void send("toggle-playback"); });
    onActivate(mute, () => { void send("toggle-mute"); });
    onActivate(feedbackAction, () => { void send("feedback-action"); });
    onActivate(selectFrame, () => { void run("select-frame"); });
    onActivate(selectNewFrame, () => { void run("select-frame"); });
    for (const control of [remove, thumbnail.reset]) {
      control.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && event.repeat) event.preventDefault();
      });
    }
    function sendVolume() {
      void send("set-volume", { value: volumeInput.valueAsNumber });
    }

    volumeInput.addEventListener("keydown", (event) => {
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault();
        const value = event.key === "Home" ? 0 : 1;
        if (volumeInput.valueAsNumber !== value) {
          volumeInput.valueAsNumber = value;
          volumeInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
        return;
      }
      const step = event.key === "ArrowUp" || event.key === "ArrowRight" ? 5
        : event.key === "ArrowDown" || event.key === "ArrowLeft" ? -5 : 0;
      if (!step) return;
      event.preventDefault();
      const previous = volumeInput.valueAsNumber;
      volumeInput.stepUp(step);
      if (previous !== volumeInput.valueAsNumber) sendVolume();
    });
    volumeInput.addEventListener("input", sendVolume);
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
        nameInput.focus(embedded ? focusOptions() : undefined);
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
      nameInput.focus(focusOptions());
    });
    onActivate(cancel, cancelCreation);
    onActivate(remove, async (event) => {
      if (isRepeatedActivation(remove, event)) return;
      activationOrigins.set(remove, event.detail === 0 ? "keyboard" : "pointer");
      if (remove.dataset.undo === "true") {
        void send("feedback-action");
        return;
      }
      await runProfileCommand("delete-profile", { profileId: state.profiles.activeProfileId });
    });
    autoStart.input.addEventListener("change", () => {
      void runProfileCommand("set-auto-start", { enabled: autoStart.input.checked });
    });
    expandWindow.input.addEventListener("change", () => {
      void run("set-view-mode", { viewMode: expandWindow.input.checked ? "fullscreen" : "player" });
    });
    for (const input of [autoStart.input, expandWindow.input, thumbnail.toggle]) {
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
    container.addEventListener("pointerdown", clearOtherActivationGuards, true);
    document.addEventListener("keydown", (event) => {
      if (container.contains(event.target)) clearOtherActivationGuards(event);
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
        if (closeAfterStart && next.view === "crop") {
          closeAfterStart = false;
          onClose();
          return;
        }
        if (sameMenuSettings(next)) {
          state = next;
          renderPlayback();
          if (view === "profiles") updateSaveState();
          return;
        }
        const choiceHadFocus = views["choose-profile"].contains(document.activeElement);
        state = next;
        if (next.view === "empty" || next.view === "choose-profile") {
          view = "home";
          creating = false;
        }
        render();
        if (!shown && next.view === "empty") selectFrame.focus(focusOptions());
        if (!shown && next.view === "choose-profile") {
          views["choose-profile"].querySelector("input:checked")?.focus(focusOptions());
        }
        if (!shown && embedded && next.view === "crop") {
          [...container.querySelectorAll("button, input")]
            .find((control) => !control.disabled && control.checkVisibility())
            ?.focus(focusOptions());
        }
        if (choiceHadFocus || choiceFocusLost) restoreChoiceFocus();
        shown = true;
        renderFeedback();
      },
      hide() {
        shown = false;
        choiceFocusLost = false;
        closeAfterStart = false;
        back.hidden = true;
        mark.hidden = false;
        heading.textContent = t("Reframe");
        heading.removeAttribute("title");
        context.textContent = "";
        context.removeAttribute("title");
      }
    };
  }

  globalThis.StreamCropPopupMenu = Object.freeze({ create });
})();
