(() => {
  if (globalThis.StreamCropCropProfiles || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const {
    PROFILE_STORE_VERSION, MAX_PROFILES_PER_CHANNEL, normalizeProfile, createProfileId,
    getAvailableProfileShortcutSlot, createDefaultThumbnail
  } = core;
  const {
    t, getChannelProfileKey, normalizeProfileName, showPageToast, reportMissingProfileShortcut,
    publishMenuState, setAutoStartSuppressedKey, clearCurrentMode
  } = globalThis.StreamCropSession;
  const { findMainVideo } = globalThis.StreamCropVideo;
  const {
    getExternalProfileChange, getProfileWriteEpoch, enqueueProfileWrite, writeProfileValue,
    beginProfileConflictRecovery
  } = globalThis.StreamCropProfileStorage;
  const startSelection = (...args) => globalThis.StreamCropFrameEditor.start(...args);

  function create({
    state, video, crop, profileStore, savedProfileKey, viewNavigation, syncShortcutView,
    refreshViewControls, showFeedback, measureThumbnailLayout,
    syncThumbnails, renderFrame
  }) {
    let activeProfileId = profileStore.activeProfileId;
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
        viewMode: state.viewMode,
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
          viewMode: profile.viewMode,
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

    function setProfileEditorBusy(busy) {
      state.profileActionInProgress = busy;
      viewNavigation.sync();
      publishMenuState();
    }

    function applyProfileState(profile) {
      activeProfileId = profile.id;
      profileStore.activeProfileId = profile.id;
      Object.assign(crop, profile.crop);
      state.viewMode = profile.viewMode;
      state.thumbnail = structuredClone(profile.thumbnail ?? createDefaultThumbnail());
      state.secondaryThumbnail = structuredClone(normalizeProfile(profile).secondaryThumbnail);
      state.thumbnailPlacement = {};
      state.lastThumbnailFrame = -Infinity;
      state.playerLayoutDirty = true;
      refreshViewControls();
    }

    async function switchProfile(profileId, { successMessage = "Profile selected" } = {}) {
      const nextProfile = getProfileById(profileId);
      if (!nextProfile || nextProfile.id === activeProfileId) return false;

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

      syncShortcutView({ onlyDuringAd: true });
      if (nextProfile.id !== activeProfileId) {
        const saved = await switchProfile(nextProfile.id, { successMessage: "" });
        if (!saved || !state.active) return false;
      } else if (persistActiveSelection) {
        const saved = await persistProfileWithFeedback();
        if (!saved || !state.active) return false;
      }
      syncShortcutView();
      showPageToast(t("Profile {name} selected", { name: nextProfile.name }), {
        duration: 1800
      });
      return true;
    }

    async function updateThumbnail(next, target = "thumbnail", { advance = false } = {}) {
      if (state.cropSuspended || state.profileActionInProgress) return false;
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
      syncThumbnails();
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
        return saved;
      } finally {
        if (state.active) {
          syncThumbnails();
          state.lastThumbnailFrame = -Infinity;
          renderFrame();
          setProfileEditorBusy(false);
        }
      }
    }

    function getProfileState() {
      return {
        limit: MAX_PROFILES_PER_CHANNEL,
        activeProfileId: activeProfileId,
        autoStart: profileStore.autoStart === true,
        profiles: profileStore.profiles.map(({ id, name, shortcutSlot }) => ({
          id, name, shortcutSlot
        }))
      };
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
        crop: { ...sourceProfile.crop }
      };
      selectionProfileStore.profiles.push(newProfile);
      selectionProfileStore.activeProfileId = newProfile.id;

      clearCurrentMode();
      startSelection(findMainVideo() || video, {
        profileStore: selectionProfileStore,
        cancelProfileStore: previousProfileStore,
        profileKey: savedProfileKey,
        manualStreamOnCancel: state.streamVisible && !state.restoreCropAfterAd,
        restoreOnCancel: true
      });
      return { ok: true };
    }

    async function renameManagedProfile(profileId, requestedName) {
      if (state.profileActionInProgress || state.cropSuspended) return { ok: false, reason: "busy" };
      const profile = getProfileById(profileId);
      if (!profile) return { ok: false, reason: "missing-profile" };
      const { name, reason } = validateProfileName(requestedName, profile.id);
      if (!name) return { ok: false, reason };
      if (name === profile.name) return { ok: true };

      const previousName = profile.name;
      profile.name = name;
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback();
        if (!saved && state.active) profile.name = previousName;
        if (saved && state.active) showFeedback(t("Profile renamed"), "success");
        return saved ? { ok: true } : { ok: false, reason: "storage" };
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
        return saved ? { ok: true } : { ok: false, reason: "storage" };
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

    async function setManagedAutoStart(enabled) {
      if (state.profileActionInProgress || state.cropSuspended) return { ok: false, reason: "busy" };
      const previous = profileStore.autoStart === true;
      if (previous === enabled) return { ok: true };
      profileStore.autoStart = enabled;
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback({
          failureMessage: "Could not save the automatic start setting."
        });
        if (!saved && state.active) profileStore.autoStart = previous;
        return saved ? { ok: true } : { ok: false, reason: "storage" };
      } finally {
        if (state.active) setProfileEditorBusy(false);
      }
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
      cancelScheduledProfileSave, switchProfile, applyProfileShortcut, updateThumbnail,
      getProfileState, createManagedProfile, renameManagedProfile, deleteManagedProfile,
      setManagedAutoStart, onExtensionStorageChanged, destroy
    };
  }

  globalThis.StreamCropCropProfiles = Object.freeze({ create });
})();
