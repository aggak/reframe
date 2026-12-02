(() => {
  if (globalThis.StreamCropCropProfiles || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const {
    ROOT_ID, PROFILE_STORE_VERSION, MAX_PROFILES_PER_CHANNEL, normalizeProfile, createProfileId,
    getAvailableProfileShortcutSlot, createDefaultThumbnail, isRuntimeMessage
  } = core;
  const {
    t, getChannelProfileKey, getProfileKeyChannel, normalizeProfileName, showPageToast,
    reportMissingProfileShortcut, publishProfileState, setAutoStartSuppressedKey, clearCurrentMode
  } = globalThis.StreamCropSession;
  const { findMainVideo } = globalThis.StreamCropVideo;
  const {
    getExternalProfileChange, getProfileWriteEpoch, enqueueProfileWrite, writeProfileValue,
    beginProfileConflictRecovery
  } = globalThis.StreamCropProfileStorage;
  const startSelection = (...args) => globalThis.StreamCropFrameEditor.start(...args);

  function create({
    state, elements, video, crop, profileStore, savedProfileKey, viewNavigation,
    shouldDisableProfileControl, syncDisplayControls, setStreamVisible, refreshViewControls,
    hideControls, releaseControls, showFeedback, measureThumbnailLayout, syncThumbnailControls,
    renderFrame
  }) {
    const {
      root, controlPanel, profileSwitcher, layoutToggle, expandWindowInput, thumbnailRows, close
    } = elements;
    const channel = getProfileKeyChannel(savedProfileKey);
    let activeProfileId = profileStore.activeProfileId;
    let renderedProfileOptions = "";
    let profileBusyFocusOriginAriaDisabled = null;
    let persistenceEnabled = true;
    let profileSaveTimer;
    let profileSavePending = false;

    function getActiveProfile() {
      return profileStore.profiles.find(({ id }) => id === activeProfileId) ?? profileStore.profiles[0];
    }

    function snapshotCurrentProfile() {
      const activeProfile = getActiveProfile();
      if (!activeProfile) return;
      Object.assign(activeProfile, {
        crop: { ...crop },
        zoom: state.zoom,
        viewMode: state.viewMode,
        fitMode: state.fitMode,
        thumbnail: structuredClone(state.thumbnail),
        secondaryThumbnail: structuredClone(state.secondaryThumbnail)
      });
      profileStore.activeProfileId = activeProfileId;
    }

    function getSerializableProfileStore() {
      snapshotCurrentProfile();
      return {
        version: PROFILE_STORE_VERSION,
        autoStart: profileStore.autoStart === true,
        activeProfileId: activeProfileId,
        profiles: profileStore.profiles.map((profile) => ({
          id: profile.id,
          name: profile.name,
          shortcutSlot: profile.shortcutSlot,
          crop: { ...profile.crop },
          zoom: profile.zoom,
          viewMode: profile.viewMode,
          fitMode: profile.fitMode,
          ...(profile.thumbnail ? { thumbnail: structuredClone(profile.thumbnail) } : {}),
          secondaryThumbnail: structuredClone(profile.secondaryThumbnail)
        }))
      };
    }

    async function persistProfile() {
      if (!persistenceEnabled || !savedProfileKey) return true;
      const profileKeyToWrite = savedProfileKey;
      const profileStoreToWrite = getSerializableProfileStore();
      const writeEpoch = getProfileWriteEpoch(profileKeyToWrite);
      profileSavePending = false;
      return await enqueueProfileWrite(profileKeyToWrite, async () => {
        if (
          !persistenceEnabled
          || writeEpoch !== getProfileWriteEpoch(profileKeyToWrite)
        ) {
          return true;
        }
        try {
          await writeProfileValue(profileKeyToWrite, profileStoreToWrite);
          return true;
        } catch {
          profileSavePending = true;
          return false;
        }
      });
    }

    async function persistProfileWithFeedback({
      successMessage = "",
      failureMessage = "Could not save the profile changes."
    } = {}) {
      const saved = await persistProfile();
      if (!state.active) return saved;
      if (!saved) {
        showFeedback(t(failureMessage), "error");
        return false;
      }
      if (successMessage) showFeedback(t(successMessage), "success");
      return true;
    }

    function scheduleProfileSave() {
      profileSavePending = true;
      clearTimeout(profileSaveTimer);
      profileSaveTimer = setTimeout(() => {
        void persistProfileWithFeedback();
      }, 180);
    }

    function cancelScheduledProfileSave() {
      clearTimeout(profileSaveTimer);
    }

    function getProfileById(profileId) {
      return profileStore.profiles.find(({ id }) => id === profileId) ?? null;
    }

    function isProfileNameTaken(name, ignoredProfileId = null) {
      const normalizedName = name.toLocaleLowerCase("en");
      return profileStore.profiles.some((profile) => (
        profile.id !== ignoredProfileId && profile.name.toLocaleLowerCase("en") === normalizedName
      ));
    }

    function renderProfileOptions() {
      const signature = JSON.stringify(profileStore.profiles.map(({ id, name }) => [id, name]));
      if (signature === renderedProfileOptions) {
        markActiveProfileChoice();
        return;
      }
      renderedProfileOptions = signature;
      const options = document.createDocumentFragment();
      for (const profile of profileStore.profiles) {
        const option = document.createElement("label");
        option.dataset.streamCropProfileOption = "";
        option.title = profile.name;
        const choice = document.createElement("input");
        choice.type = "radio";
        choice.name = `${ROOT_ID}_profile_choice`;
        choice.value = profile.id;
        choice.checked = profile.id === activeProfileId;
        const name = document.createElement("span");
        name.textContent = profile.name;
        option.append(choice, name);
        options.appendChild(option);
      }
      profileSwitcher.replaceChildren(options);
    }

    function getProfileChoices() {
      return [...profileSwitcher.querySelectorAll("input[type=\"radio\"]")];
    }

    function markActiveProfileChoice() {
      for (const choice of getProfileChoices()) choice.checked = choice.value === activeProfileId;
    }

    function syncProfileChoicesDisabled() {
      for (const choice of getProfileChoices()) {
        choice.disabled = shouldDisableProfileControl(choice);
      }
    }

    function syncProfileControls() {
      renderProfileOptions();
      syncProfileChoicesDisabled();
      layoutToggle.disabled = shouldDisableProfileControl(layoutToggle);
      expandWindowInput.disabled = state.cropSuspended || state.profileActionInProgress;
      close.disabled = shouldDisableProfileControl(close);
      announceProfileState();
    }

    function setProfileEditorBusy(busy, { syncControls = true } = {}) {
      const wasBusy = state.profileActionInProgress;
      if (busy && !wasBusy) {
        const focusCandidate = document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
        const safeBusyOrigins = [
          ...getProfileChoices(),
          ...thumbnailRows.flatMap(({ input, edit, reset, position, size }) => (
            [input, edit, reset, position, size]
          ))
        ];
        state.profileBusyFocusOrigin = focusCandidate
          && safeBusyOrigins.includes(focusCandidate)
          && root.contains(focusCandidate)
          && !focusCandidate.hidden
          && !focusCandidate.closest("[hidden], [inert]")
          ? focusCandidate
          : null;
        if (state.profileBusyFocusOrigin && document.activeElement !== state.profileBusyFocusOrigin) {
          state.profileBusyFocusOrigin.focus({ preventScroll: true });
        }
        profileBusyFocusOriginAriaDisabled = state.profileBusyFocusOrigin
          ?.getAttribute("aria-disabled") ?? null;
      }
      if (!busy && wasBusy && state.profileBusyFocusOrigin) {
        if (profileBusyFocusOriginAriaDisabled === null) {
          state.profileBusyFocusOrigin.removeAttribute("aria-disabled");
        } else {
          state.profileBusyFocusOrigin.setAttribute(
            "aria-disabled",
            profileBusyFocusOriginAriaDisabled
          );
        }
      }
      state.profileActionInProgress = busy;
      viewNavigation.sync();
      syncThumbnailControls();
      controlPanel.setAttribute("aria-busy", String(busy));
      if (syncControls) syncProfileControls();
      if (busy && state.profileBusyFocusOrigin) {
        state.profileBusyFocusOrigin.setAttribute("aria-disabled", "true");
      }
      if (!busy && wasBusy) {
        const focusOrigin = state.profileBusyFocusOrigin;
        state.profileBusyFocusOrigin = null;
        profileBusyFocusOriginAriaDisabled = null;
        requestAnimationFrame(() => {
          if (!state.active || !focusOrigin || document.activeElement !== document.body) return;
          const originAvailable = focusOrigin?.isConnected
            && !focusOrigin.hidden
            && !focusOrigin.closest("[hidden], [inert]")
            && !("disabled" in focusOrigin && focusOrigin.disabled);
          if (originAvailable) focusOrigin.focus({ preventScroll: true });
        });
      }
    }

    function applyProfileState(profile) {
      activeProfileId = profile.id;
      profileStore.activeProfileId = profile.id;
      Object.assign(crop, profile.crop);
      state.zoom = profile.zoom;
      state.viewMode = profile.viewMode;
      state.fitMode = profile.fitMode;
      state.thumbnail = structuredClone(profile.thumbnail ?? createDefaultThumbnail());
      state.secondaryThumbnail = structuredClone(normalizeProfile(profile).secondaryThumbnail);
      state.thumbnailPlacement = {};
      state.lastThumbnailFrame = -Infinity;
      syncDisplayControls();
      state.playerLayoutDirty = true;
      renderProfileOptions();
      refreshViewControls();
    }

    async function switchProfile(profileId, { successMessage = "Profile selected" } = {}) {
      const nextProfile = getProfileById(profileId);
      if (!nextProfile || nextProfile.id === activeProfileId) {
        markActiveProfileChoice();
        return false;
      }

      clearTimeout(profileSaveTimer);
      snapshotCurrentProfile();
      const previousProfile = getActiveProfile();
      applyProfileState(nextProfile);
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback({ successMessage });
        if (!saved && state.active) applyProfileState(previousProfile);
        return saved;
      } finally {
        if (state.active) setProfileEditorBusy(false);
      }
    }

    async function applyProfileShortcut(
      shortcutSlot,
      { persistActiveSelection = false } = {}
    ) {
      if (!state.active) return false;
      if (state.profileActionInProgress || state.cropSuspended
        || savedProfileKey !== getChannelProfileKey()) {
        showPageToast(t("Finish the current task before switching profiles."));
        return false;
      }

      const nextProfile = profileStore.profiles.find(
        (profile) => profile.shortcutSlot === shortcutSlot
      );
      if (!nextProfile) {
        reportMissingProfileShortcut(shortcutSlot);
        return false;
      }

      if (nextProfile.id !== activeProfileId) {
        const saved = await switchProfile(nextProfile.id, { successMessage: "" });
        if (!saved || !state.active) return false;
      } else if (persistActiveSelection) {
        const saved = await persistProfileWithFeedback();
        if (!saved || !state.active) return false;
      }
      if (state.streamVisible) setStreamVisible(false);
      showPageToast(t("Profile {name} selected", { name: nextProfile.name }), {
        duration: 1800
      });
      if (!state.menuOpen) {
        releaseControls();
        hideControls();
      }
      return true;
    }

    async function updateThumbnail(next, target = "thumbnail", { advance = false } = {}) {
      if (state.cropSuspended || state.profileActionInProgress) return;
      const secondary = target === "secondaryThumbnail";
      const index = secondary ? 1 : 0;
      const previous = secondary ? state.secondaryThumbnail : state.thumbnail;
      const layout = measureThumbnailLayout();
      const previousPlacement = state.thumbnailPlacement;
      const settings = [state.thumbnail, state.secondaryThumbnail];
      const currentCorner = layout[index]?.corner ?? previous.corner;
      settings[index] = advance ? { ...next, corner: core.getNextThumbnailCorner(currentCorner) } : next;
      state.thumbnailPlacement = next.enabled
        ? { anchor: 1 - index, anchorCorner: layout[1 - index]?.corner } : {};
      if (next.enabled) {
        const resolved = measureThumbnailLayout(settings,
          { ...state.thumbnailPlacement, ...(advance ? { skipCorner: currentCorner } : {}) });
        next = { ...next, corner: resolved[index]?.corner ?? settings[index].corner };
      }
      if (secondary) state.secondaryThumbnail = next;
      else state.thumbnail = next;
      state.lastThumbnailFrame = -Infinity;
      setProfileEditorBusy(true);
      syncThumbnailControls();
      renderFrame();
      try {
        const saved = await persistProfileWithFeedback({
          failureMessage: secondary ? "Could not save thumbnail B."
            : "Could not save thumbnail A."
        });
        if (!saved && state.active) {
          if (secondary) state.secondaryThumbnail = previous;
          else state.thumbnail = previous;
          state.thumbnailPlacement = previousPlacement;
        }
      } finally {
        if (state.active) {
          setProfileEditorBusy(false);
          syncThumbnailControls();
          state.lastThumbnailFrame = -Infinity;
          renderFrame();
        }
      }
    }

    function getProfileState() {
      return {
        channel,
        limit: MAX_PROFILES_PER_CHANNEL,
        activeProfileId: activeProfileId,
        autoStart: profileStore.autoStart === true,
        busy: state.profileActionInProgress || state.cropSuspended,
        profiles: profileStore.profiles.map(({ id, name, shortcutSlot }) => ({
          id, name, shortcutSlot
        }))
      };
    }

    function announceProfileState() {
      if (state.active) publishProfileState(getProfileState());
    }

    function validateProfileName(requestedName, ignoredProfileId = null) {
      const name = normalizeProfileName(requestedName, "");
      if (!name) return { name: null, reason: "empty-name" };
      if (isProfileNameTaken(name, ignoredProfileId)) return { name: null, reason: "duplicate-name" };
      return { name, reason: "" };
    }

    function createManagedProfile(requestedName) {
      if (state.profileActionInProgress || state.cropSuspended) return { ok: false, reason: "busy" };
      const { name, reason } = validateProfileName(requestedName);
      if (!name) return { ok: false, reason };

      snapshotCurrentProfile();
      const previousProfileStore = getSerializableProfileStore();
      const selectionProfileStore = getSerializableProfileStore();
      const sourceProfile = selectionProfileStore.profiles.find(
        ({ id }) => id === selectionProfileStore.activeProfileId
      ) ?? selectionProfileStore.profiles[0];
      const shortcutSlot = getAvailableProfileShortcutSlot(selectionProfileStore.profiles);
      if (shortcutSlot === null) return { ok: false, reason: "limit" };

      const newProfile = {
        ...sourceProfile,
        id: createProfileId(),
        name,
        shortcutSlot,
        crop: { ...sourceProfile.crop },
        zoom: 1
      };
      selectionProfileStore.profiles.push(newProfile);
      selectionProfileStore.activeProfileId = newProfile.id;

      clearCurrentMode();
      startSelection(findMainVideo() || video, {
        profileStore: selectionProfileStore,
        cancelProfileStore: previousProfileStore,
        profileKey: savedProfileKey,
        restoreOnCancel: true,
        returnMenuView: "profiles"
      });
      return { ok: true, selecting: true };
    }

    async function renameManagedProfile(profileId, requestedName) {
      if (state.profileActionInProgress || state.cropSuspended) return { ok: false, reason: "busy" };
      const profile = getProfileById(profileId);
      if (!profile) return { ok: false, reason: "missing-profile" };
      const { name, reason } = validateProfileName(requestedName, profile.id);
      if (!name) return { ok: false, reason };
      if (name === profile.name) return { ok: true, state: getProfileState() };

      const previousName = profile.name;
      profile.name = name;
      renderProfileOptions();
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback();
        if (!saved && state.active) {
          profile.name = previousName;
          renderProfileOptions();
        }
        if (saved && state.active) showFeedback(t("Profile renamed"), "success");
        return saved ? { ok: true, state: getProfileState() } : { ok: false, reason: "storage" };
      } finally {
        if (state.active) setProfileEditorBusy(false);
      }
    }

    async function deleteManagedProfile(profileId) {
      if (state.profileActionInProgress || state.cropSuspended) return { ok: false, reason: "busy" };
      if (profileStore.profiles.length <= 1) return { ok: false, reason: "last-profile" };
      const deletedIndex = profileStore.profiles.findIndex(({ id }) => id === profileId);
      if (deletedIndex === -1) return { ok: false, reason: "missing-profile" };

      snapshotCurrentProfile();
      const [deletedProfile] = profileStore.profiles.splice(deletedIndex, 1);
      const wasActive = deletedProfile.id === activeProfileId;
      if (wasActive) {
        applyProfileState(
          profileStore.profiles[Math.min(deletedIndex, profileStore.profiles.length - 1)]
        );
      }
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback();
        if (!saved && state.active) {
          profileStore.profiles.splice(deletedIndex, 0, deletedProfile);
          if (wasActive) applyProfileState(deletedProfile);
          return { ok: false, reason: "storage" };
        }
        if (saved && state.active) {
          showFeedback(t("Profile deleted"), "success", {
            duration: 8000,
            actionLabel: "Undo",
            onAction: () => { void restoreDeletedProfile(deletedProfile, deletedIndex); }
          });
        }
        return saved ? { ok: true, state: getProfileState() } : { ok: false, reason: "storage" };
      } finally {
        if (state.active) setProfileEditorBusy(false);
      }
    }

    async function restoreDeletedProfile(deletedProfile, deletedIndex) {
      if (!state.active || state.profileActionInProgress || getProfileById(deletedProfile.id)) return;
      if (
        profileStore.profiles.length >= MAX_PROFILES_PER_CHANNEL
        || isProfileNameTaken(deletedProfile.name)
      ) {
        showFeedback(t("Could not restore the profile."), "error");
        return;
      }
      const profileBeforeRestore = getActiveProfile();
      profileStore.profiles.splice(
        Math.min(deletedIndex, profileStore.profiles.length),
        0,
        deletedProfile
      );
      applyProfileState(deletedProfile);
      setProfileEditorBusy(true);
      try {
        const restored = await persistProfileWithFeedback({
          failureMessage: "Could not restore the profile."
        });
        if (!restored && state.active) {
          profileStore.profiles = profileStore.profiles.filter(
            ({ id }) => id !== deletedProfile.id
          );
          if (profileBeforeRestore) applyProfileState(profileBeforeRestore);
        } else if (restored && state.active) {
          showFeedback(t("Profile restored"), "success");
        }
      } finally {
        if (state.active) setProfileEditorBusy(false);
      }
    }

    async function selectManagedProfile(profileId) {
      if (state.profileActionInProgress || state.cropSuspended) return { ok: false, reason: "busy" };
      if (profileId === activeProfileId) return { ok: true, state: getProfileState() };
      if (!getProfileById(profileId)) return { ok: false, reason: "missing-profile" };
      const saved = await switchProfile(profileId);
      if (saved && state.active && state.streamVisible) setStreamVisible(false);
      return saved ? { ok: true, state: getProfileState() } : { ok: false, reason: "storage" };
    }

    async function setManagedAutoStart(enabled) {
      if (state.profileActionInProgress || state.cropSuspended) return { ok: false, reason: "busy" };
      const previous = profileStore.autoStart === true;
      if (previous === enabled) return { ok: true, state: getProfileState() };
      profileStore.autoStart = enabled;
      setProfileEditorBusy(true, { syncControls: false });
      try {
        const saved = await persistProfileWithFeedback({
          failureMessage: "Could not save the automatic start setting."
        });
        if (!saved && state.active) profileStore.autoStart = previous;
        return saved ? { ok: true, state: getProfileState() } : { ok: false, reason: "storage" };
      } finally {
        if (state.active) setProfileEditorBusy(false, { syncControls: false });
        announceProfileState();
      }
    }

    function handleProfileManagementMessage(message) {
      if (savedProfileKey !== getChannelProfileKey()) return { ok: false, reason: "not-ready" };
      if (isRuntimeMessage(message, "get-profile-state")) {
        return { ok: true, state: getProfileState() };
      }
      if (isRuntimeMessage(message, "select-profile")) {
        return selectManagedProfile(message.profileId);
      }
      if (isRuntimeMessage(message, "create-profile")) {
        return createManagedProfile(message.name);
      }
      if (isRuntimeMessage(message, "rename-profile")) {
        return renameManagedProfile(message.profileId, message.name);
      }
      if (isRuntimeMessage(message, "delete-profile")) {
        return deleteManagedProfile(message.profileId);
      }
      if (isRuntimeMessage(message, "set-auto-start")) {
        return setManagedAutoStart(message.enabled === true);
      }
      return null;
    }

    function onProfileSwitcherChange(event) {
      const choice = event.target;
      if (!(choice instanceof HTMLInputElement) || choice.type !== "radio") return;
      if (state.profileActionInProgress) {
        markActiveProfileChoice();
        return;
      }
      void switchProfile(choice.value);
      releaseControls();
    }

    function onExtensionStorageChanged(changes, areaName) {
      const currentProfileChange = getExternalProfileChange(changes, areaName, savedProfileKey);
      if (!currentProfileChange) return;
      if (currentProfileChange.newValue === undefined && !persistenceEnabled) return;
      clearTimeout(profileSaveTimer);
      persistenceEnabled = false;
      void beginProfileConflictRecovery(savedProfileKey, currentProfileChange.newValue);
      setAutoStartSuppressedKey(savedProfileKey);
      if (state.active) {
        showPageToast(t(currentProfileChange.newValue === undefined
          ? "Extension data deleted"
          : "Reopen Reframe to load the profiles changed in another tab."), {
          duration: 4800
        });
        clearCurrentMode();
      }
    }

    function destroy() {
      cancelScheduledProfileSave();
      if (!state.profileActionInProgress && profileSavePending) void persistProfile();
    }

    return {
      getSerializableProfileStore, persistProfile, persistProfileWithFeedback, scheduleProfileSave,
      cancelScheduledProfileSave, renderProfileOptions, syncProfileChoicesDisabled,
      applyProfileShortcut, updateThumbnail, getProfileState, announceProfileState,
      handleProfileManagementMessage, onProfileSwitcherChange, onExtensionStorageChanged, destroy
    };
  }

  globalThis.StreamCropCropProfiles = Object.freeze({ create });
})();
