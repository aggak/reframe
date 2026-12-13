(() => {
  if (globalThis.StreamCropPlaybackControls) return;

  const DEFAULT_AUDIBLE_VOLUME = 0.5;

  function create({ video, t, showFeedback, onChange }) {
    const { clamp, createEventScope } = globalThis.StreamCropCore;
    const { audioControls, setPageVolume } = globalThis.StreamCropSites.getCurrentSite();
    const events = createEventScope();
    let playbackIntent = null;
    let playbackIntentTimer = null;
    let lastAudibleVolume = video.volume > 0 ? video.volume : DEFAULT_AUDIBLE_VOLUME;
    let destroyed = false;

    function isPlaybackRequested() {
      return playbackIntent ?? !video.paused;
    }

    function notify() {
      if (!destroyed) onChange();
    }

    function setPlaybackIntent(intent) {
      playbackIntent = intent;
      clearTimeout(playbackIntentTimer);
      playbackIntentTimer = setTimeout(() => {
        playbackIntent = null;
        playbackIntentTimer = null;
        notify();
      }, 5000);
    }

    function clearPlaybackIntent() {
      playbackIntent = null;
      clearTimeout(playbackIntentTimer);
      playbackIntentTimer = null;
    }

    function onStreamPlaybackSettled() {
      const reached = playbackIntent === !video.paused;
      if (reached) clearPlaybackIntent();
      notify();
    }

    function getState() {
      return {
        paused: !isPlaybackRequested(),
        muted: video.muted || video.volume === 0,
        volume: video.volume
      };
    }

    function togglePlayback() {
      if (isPlaybackRequested()) {
        setPlaybackIntent(false);
        video.pause();
      } else {
        setPlaybackIntent(true);
        void playStream();
      }
      notify();
    }

    async function playStream() {
      try {
        await video.play();
      } catch (error) {
        if (destroyed) return;
        if (error?.name === "AbortError") return;
        clearPlaybackIntent();
        showFeedback(t("The stream could not be played"), "error");
        notify();
      }
    }

    function findStreamAudioControl(selector) {
      const player = video.closest(audioControls.player);
      return player?.querySelector(selector) ?? null;
    }

    function rememberAudibleVolume() {
      if (video.volume > 0) lastAudibleVolume = video.volume;
    }

    function toggleMute() {
      if (!audioControls) {
        if (video.muted || video.volume === 0) {
          if (video.volume === 0) video.volume = lastAudibleVolume;
          video.muted = false;
        } else {
          video.muted = true;
        }
        notify();
        return;
      }
      const button = findStreamAudioControl(audioControls.mute);
      if (button && !button.disabled) {
        button.click();
      } else {
        showFeedback(t("The player audio controls are temporarily unavailable."), "error");
      }
      notify();
    }

    function setVideoVolume(volume) {
      if (volume > 0) lastAudibleVolume = volume;
      if (volume > 0 && video.muted) {
        const button = audioControls ? findStreamAudioControl(audioControls.mute) : null;
        if (button && !button.disabled) {
          button.click();
        } else {
          video.muted = false;
        }
      }
      video.volume = volume;
    }

    async function setPlayerVolume(volume) {
      let response = null;
      try {
        response = await chrome.runtime.sendMessage({ type: "set-page-volume", volume });
      } catch {}
      if (destroyed || response?.ok === true) return;
      setVideoVolume(volume);
      notify();
    }

    function setVolume(value) {
      const nextVolume = clamp(Number(value), 0, 1);
      if (!Number.isFinite(nextVolume)) return;
      if (!audioControls?.volume) {
        if (setPageVolume) {
          void setPlayerVolume(nextVolume);
        } else {
          setVideoVolume(nextVolume);
        }
        notify();
        return;
      }
      const slider = findStreamAudioControl(audioControls.volume);
      if (slider && !slider.disabled) {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setValue.call(slider, String(nextVolume));
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        showFeedback(t("The player audio controls are temporarily unavailable."), "error");
      }
      notify();
    }

    for (const eventName of ["playing", "pause"]) {
      events.listen(video, eventName, onStreamPlaybackSettled);
    }
    events.listen(video, "play", notify);
    events.listen(video, "volumechange", () => {
      rememberAudibleVolume();
      notify();
    });

    function destroy() {
      destroyed = true;
      events.clear();
      clearPlaybackIntent();
    }

    return { getState, togglePlayback, toggleMute, setVolume, destroy };
  }

  globalThis.StreamCropPlaybackControls = Object.freeze({ create });
})();
