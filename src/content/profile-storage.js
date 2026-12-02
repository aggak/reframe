(() => {
  if (globalThis.StreamCropProfileStorage) return;
  const { stringifyCanonicalStorageValue } = globalThis.StreamCropCore;

  const REMOVED_PROFILE_FINGERPRINT = "\u0000stream-crop-removed";
  const pendingOwnProfileWrites = new Map();
  const profileWriteQueues = new Map();
  const profileWriteEpochs = new Map();
  const profileConflictRecoveries = new Map();

  function recordOwnProfileWrite(profileKey, fingerprint) {
    let fingerprints = pendingOwnProfileWrites.get(profileKey);
    if (!fingerprints) {
      fingerprints = new Map();
      pendingOwnProfileWrites.set(profileKey, fingerprints);
    }
    let tokens = fingerprints.get(fingerprint);
    if (!tokens) {
      tokens = new Set();
      fingerprints.set(fingerprint, tokens);
    }
    const token = {};
    tokens.add(token);
    return token;
  }

  function releaseOwnProfileWrite(profileKey, fingerprint, token) {
    const fingerprints = pendingOwnProfileWrites.get(profileKey);
    const tokens = fingerprints?.get(fingerprint);
    if (!tokens?.delete(token)) return false;
    if (tokens.size === 0) fingerprints.delete(fingerprint);
    if (fingerprints.size === 0) pendingOwnProfileWrites.delete(profileKey);
    return true;
  }

  function consumeOwnProfileWrite(profileKey, fingerprint) {
    const tokens = pendingOwnProfileWrites.get(profileKey)?.get(fingerprint);
    const token = tokens?.values().next().value;
    return token ? releaseOwnProfileWrite(profileKey, fingerprint, token) : false;
  }

  function scheduleOwnProfileWriteCleanup(profileKey, fingerprint, token) {
    setTimeout(() => {
      releaseOwnProfileWrite(profileKey, fingerprint, token);
    }, 8000);
  }

  function getProfileChangeFingerprint(value) {
    return value === undefined
      ? REMOVED_PROFILE_FINGERPRINT
      : stringifyCanonicalStorageValue(value);
  }

  function getExternalProfileChange(changes, areaName, profileKey) {
    if (areaName !== "local" || !profileKey) return null;
    const profileChange = changes[profileKey];
    if (!profileChange) return null;
    const fingerprint = getProfileChangeFingerprint(profileChange.newValue);
    return consumeOwnProfileWrite(profileKey, fingerprint) ? null : profileChange;
  }

  async function writeProfileValue(profileKey, value) {
    const fingerprint = getProfileChangeFingerprint(value);
    const token = recordOwnProfileWrite(profileKey, fingerprint);
    try {
      if (value === undefined) await chrome.storage.local.remove(profileKey);
      else await chrome.storage.local.set({ [profileKey]: value });
      scheduleOwnProfileWriteCleanup(profileKey, fingerprint, token);
    } catch (error) {
      releaseOwnProfileWrite(profileKey, fingerprint, token);
      throw error;
    }
  }

  function getProfileWriteEpoch(profileKey) {
    return profileWriteEpochs.get(profileKey) ?? 0;
  }

  function cancelPendingProfileWrites(profileKey) {
    profileWriteEpochs.set(profileKey, getProfileWriteEpoch(profileKey) + 1);
  }

  function enqueueProfileWrite(profileKey, task) {
    const previousWrite = profileWriteQueues.get(profileKey) ?? Promise.resolve();
    const write = (async () => {
      await previousWrite;
      return await task();
    })();
    const tail = (async () => {
      try {
        await write;
      } catch {
      } finally {
        if (profileWriteQueues.get(profileKey) === tail) profileWriteQueues.delete(profileKey);
      }
    })();
    profileWriteQueues.set(profileKey, tail);
    return write;
  }

  async function drainProfileWriteQueues(profileKey = null) {
    while (true) {
      const entries = profileKey === null
        ? [...profileWriteQueues.entries()]
        : profileWriteQueues.has(profileKey)
          ? [[profileKey, profileWriteQueues.get(profileKey)]]
          : [];
      if (entries.length === 0) return;
      await Promise.all(entries.map(([, tail]) => tail));
      const unchanged = entries.every(([key, tail]) => profileWriteQueues.get(key) === tail);
      if (unchanged && (profileKey !== null || entries.length === profileWriteQueues.size)) return;
    }
  }

  function beginProfileConflictRecovery(profileKey, externalValue) {
    const existingRecovery = profileConflictRecoveries.get(profileKey);
    if (existingRecovery) {
      existingRecovery.value = structuredClone(externalValue);
      existingRecovery.fingerprint = getProfileChangeFingerprint(externalValue);
      existingRecovery.revision += 1;
      cancelPendingProfileWrites(profileKey);
      return existingRecovery.promise;
    }

    const recovery = {
      value: structuredClone(externalValue),
      fingerprint: getProfileChangeFingerprint(externalValue),
      revision: 1,
      promise: null,
      listener: null
    };
    recovery.listener = (changes, areaName) => {
      if (areaName !== "local") return;
      const change = changes[profileKey];
      if (!change) return;
      const fingerprint = getProfileChangeFingerprint(change.newValue);
      if (consumeOwnProfileWrite(profileKey, fingerprint)) return;
      recovery.value = structuredClone(change.newValue);
      recovery.fingerprint = fingerprint;
      recovery.revision += 1;
      cancelPendingProfileWrites(profileKey);
    };
    chrome.storage.onChanged.addListener(recovery.listener);
    cancelPendingProfileWrites(profileKey);
    profileConflictRecoveries.set(profileKey, recovery);

    recovery.promise = (async () => {
      try {
        while (true) {
          const revision = recovery.revision;
          await drainProfileWriteQueues(profileKey);
          if (revision !== recovery.revision) continue;
          const stored = await chrome.storage.local.get(profileKey);
          if (revision !== recovery.revision) continue;
          const currentValue = stored[profileKey];
          if (getProfileChangeFingerprint(currentValue) !== recovery.fingerprint) {
            await writeProfileValue(profileKey, recovery.value);
          }
          if (revision === recovery.revision) return;
        }
      } catch (error) {
        console.error("Extension: could not preserve an external profile change.", error);
      } finally {
        chrome.storage.onChanged.removeListener(recovery.listener);
        if (profileConflictRecoveries.get(profileKey) === recovery) {
          profileConflictRecoveries.delete(profileKey);
        }
      }
    })();
    return recovery.promise;
  }

  async function settleProfileWrites(profileKey) {
    await profileConflictRecoveries.get(profileKey)?.promise;
    await drainProfileWriteQueues(profileKey);
  }

  globalThis.StreamCropProfileStorage = Object.freeze({
    getExternalProfileChange,
    getProfileWriteEpoch,
    enqueueProfileWrite,
    writeProfileValue,
    beginProfileConflictRecovery,
    settleProfileWrites
  });
})();
