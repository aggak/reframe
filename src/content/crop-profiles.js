(() => {
  if (globalThis.StreamCropCropProfiles || !globalThis.StreamCropSession) return;

  const core = globalThis.StreamCropCore;
  const {
    PROFILE_STORE_VERSION, MAX_PROFILES_PER_CHANNEL, createProfileId,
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
    refreshViewControls, showFeedback, syncThumbnail, renderFrame
  }) {
    let activeProfileId = profileStore.activeProfileId;
    let persistenceEnabled = true;
    let profileSaveTimer;
    let profileSavePending = false;
    let pendingProfileSwitch = null;

    function getActiveProfile() {
      return profileStore.profiles.find(({ id }) => id === activeProfileId) ?? profileStore.profiles[0];
    }

    function isDefaultDisabledThumbnail(thumbnail) {
      return !thumbnail.enabled && !thumbnail.crop
        && thumbnail.corner === core.DEFAULT_THUMBNAIL_CORNER
        && thumbnail.size === core.DEFAULT_THUMBNAIL_SIZE;
    }

    function snapshotCurrentProfile() {
      const activeProfile = getActiveProfile();
      if (!activeProfile) return;
      Object.assign(activeProfile, {
        crop: { ...crop },
        viewMode: state.viewMode
      });
      if (isDefaultDisabledThumbnail(state.thumbnail)) delete activeProfile.thumbnail;
      else activeProfile.thumbnail = structuredClone(state.thumbnail);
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
          ...(profile.thumbnail ? { thumbnail: structuredClone(profile.thumbnail) } : {})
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
      failureMessage = "Could not save the profile changes."
    } = {}) {
      const saved = await persistProfile();
      if (!state.active) return saved;
      if (!saved) {
        showFeedback(t(failureMessage), "error");
        return false;
      }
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
      state.playerLayoutDirty = true;
      refreshViewControls();
    }

    async function switchProfile(profileId) {
      const run = performProfileSwitch(profileId);
      pendingProfileSwitch = run;
      try {
        return await run;
      } finally {
        if (pendingProfileSwitch === run) pendingProfileSwitch = null;
      }
    }

    async function performProfileSwitch(profileId) {
      const nextProfile = getProfileById(profileId);
      if (!nextProfile || nextProfile.id === activeProfileId) return false;

      clearTimeout(profileSaveTimer);
      snapshotCurrentProfile();
      const previousProfile = getActiveProfile();
      applyProfileState(nextProfile);
      setProfileEditorBusy(true);
      try {
        const saved = await persistProfileWithFeedback();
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
        showPageToast(t("Finish the current action before switching profiles"));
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
        const saved = await switchProfile(nextProfile.id);
        if (!saved || !state.active) return false;
      } else if (persistActiveSelection) {
        const saved = await persistProfileWithFeedback();
        if (!saved || !state.active) return false;
      }
      syncShortcutView();
      showPageToast(core.shortenProfileName(nextProfile.name), {
        duration: 1800,
        icon: "profiles",
        announcement: t("Profile {name} selected", { name: nextProfile.name })
      });
      return true;
    }

    async function updateThumbnail(next) {
      if (state.cropSuspended || state.profileActionInProgress) return false;
      const previous = state.thumbnail;
      state.thumbnail = next;
      setProfileEditorBusy(true);
      syncThumbnail();
      renderFrame();
      try {
        const saved = await persistProfileWithFeedback({
          failureMessage: "Could not save the thumbnail."
        });
        if (!saved && state.active) state.thumbnail = previous;
        return saved;
      } finally {
        if (state.active) {
          syncThumbnail();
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

      const previousProfileStore = getSerializableProfileStore();
      const selectionProfileStore = structuredClone(previousProfileStore);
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
        restoreOnCancel: !state.awaitingCrop,
        preserveAutoStartSuppression: state.awaitingCrop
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
          ? "Data deleted"
          : "Your profiles changed. Reopen Reframe."), {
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
      getSerializableProfileStore, persistProfile, scheduleProfileSave,
      waitForProfileSwitch: () => pendingProfileSwitch ?? Promise.resolve(),
      cancelScheduledProfileSave, switchProfile, applyProfileShortcut, updateThumbnail,
      getProfileState, createManagedProfile, renameManagedProfile, deleteManagedProfile,
      setManagedAutoStart, onExtensionStorageChanged, destroy
    };
  }

  globalThis.StreamCropCropProfiles = Object.freeze({ create });
})();
