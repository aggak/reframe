(() => {
  if (globalThis.StreamCropPlaybackControls) return;

  function create({ video, t, showFeedback, onChange }) {
    const { clamp, createEventScope } = globalThis.StreamCropCore;
    const events = createEventScope();
    let playbackIntent = null;
    let playbackIntentTimer = null;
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
      const player = video.closest('[data-a-target="video-player"], .video-player');
      return player?.querySelector(selector) ?? null;
    }

    function toggleMute() {
      const button = findStreamAudioControl('[data-a-target="player-mute-unmute-button"]');
      if (button && !button.disabled) {
        button.click();
      } else {
        showFeedback(t("Twitch audio controls are temporarily unavailable."), "error");
      }
      notify();
    }

    function setVolume(value) {
      const nextVolume = clamp(Number(value), 0, 1);
      if (!Number.isFinite(nextVolume)) return;
      const slider = findStreamAudioControl('input[data-a-target="player-volume-slider"]');
      if (slider && !slider.disabled) {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setValue.call(slider, String(nextVolume));
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        showFeedback(t("Twitch audio controls are temporarily unavailable."), "error");
      }
      notify();
    }

    for (const eventName of ["playing", "pause"]) {
      events.listen(video, eventName, onStreamPlaybackSettled);
    }
    for (const eventName of ["play", "volumechange"]) {
      events.listen(video, eventName, notify);
    }

    function destroy() {
      destroyed = true;
      events.clear();
      clearPlaybackIntent();
    }

    return { getState, togglePlayback, toggleMute, setVolume, destroy };
  }

  globalThis.StreamCropPlaybackControls = Object.freeze({ create });
})();
