(() => {
  if (globalThis.StreamCropPlaybackControls) return;

  function create({ video, playPauseStream, muteStream, volumeInput, volumeValue,
    t, setButtonContent, showFeedback }) {
    const { clamp, createEventScope } = globalThis.StreamCropCore;
    const events = createEventScope();
    // Track playback intent until Twitch settles its transient play/pause events.
    let playbackIntent = null;
    let playbackIntentTimer = null;
    let destroyed = false;

    function isPlaybackRequested() {
      return playbackIntent ?? !video.paused;
    }

    function setPlaybackIntent(intent) {
      playbackIntent = intent;
      clearTimeout(playbackIntentTimer);
      // Fall back to actual playback state if the request never settles.
      playbackIntentTimer = setTimeout(() => {
        playbackIntent = null;
        playbackIntentTimer = null;
        syncStreamControls();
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
      syncStreamControls();
    }

    function syncStreamControls() {
      if (destroyed) return;
      const paused = !isPlaybackRequested();
      const muted = video.muted || video.volume === 0;
      const volumePercent = Math.round(video.volume * 100);

      setButtonContent(
        playPauseStream,
        t(paused ? "Play" : "Pause"),
        paused ? "play" : "pause",
        { iconOnly: true, iconVariants: ["play", "pause"] }
      );
      playPauseStream.setAttribute("aria-label", t(paused ? "Play stream" : "Pause stream"));
      setButtonContent(
        muteStream,
        t(muted ? "Unmute" : "Mute"),
        muted ? "muted" : "volume",
        { iconOnly: true, iconVariants: ["volume", "muted"] }
      );
      muteStream.setAttribute("aria-label", t(muted ? "Unmute stream" : "Mute stream"));
      volumeInput.value = String(video.volume);
      volumeInput.dataset.streamCropMuted = String(muted);
      volumeInput.setAttribute(
        "aria-valuetext",
        muted
          ? t("{percent} percent, muted", { percent: volumePercent })
          : t("{percent} percent", { percent: volumePercent })
      );
      volumeValue.value = muted
        ? t("{percent}% · muted", { percent: volumePercent })
        : `${volumePercent}%`;
      volumeValue.textContent = volumeValue.value;
    }

    function onPlayPauseStreamClick() {
      if (isPlaybackRequested()) {
        setPlaybackIntent(false);
        video.pause();
      } else {
        setPlaybackIntent(true);
        void playStream();
      }
      syncStreamControls();
    }

    async function playStream() {
      try {
        await video.play();
      } catch (error) {
        if (destroyed) return;
        // Twitch retries playback interrupted by a pause or source change.
        if (error?.name === "AbortError") return;
        clearPlaybackIntent();
        showFeedback(t("The stream could not be played"), "error");
        syncStreamControls();
      }
    }

    function findStreamAudioControl(selector) {
      // Resolve current controls within this video's player; Twitch may replace or duplicate them.
      const player = video.closest('[data-a-target="video-player"], .video-player');
      return player?.querySelector(selector) ?? null;
    }

    function onMuteStreamClick() {
      const button = findStreamAudioControl('[data-a-target="player-mute-unmute-button"]');
      if (button && !button.disabled) {
        button.click();
      } else {
        showFeedback(t("Twitch audio controls are temporarily unavailable."), "error");
      }
      syncStreamControls();
    }

    function onVolumeInput() {
      const nextVolume = clamp(volumeInput.valueAsNumber, 0, 1);
      if (!Number.isFinite(nextVolume)) return;
      const slider = findStreamAudioControl('input[data-a-target="player-volume-slider"]');
      if (slider && !slider.disabled) {
        // Bypass React's value tracker so Twitch updates and persists its own audio state.
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        setValue.call(slider, String(nextVolume));
        slider.dispatchEvent(new Event("input", { bubbles: true }));
        slider.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        showFeedback(t("Twitch audio controls are temporarily unavailable."), "error");
      }
      syncStreamControls();
    }

    events.listen(playPauseStream, "click", onPlayPauseStreamClick);
    events.listen(muteStream, "click", onMuteStreamClick);
    events.listen(volumeInput, "input", onVolumeInput);
    for (const eventName of ["playing", "pause"]) {
      events.listen(video, eventName, onStreamPlaybackSettled);
    }
    for (const eventName of ["play", "volumechange"]) {
      events.listen(video, eventName, syncStreamControls);
    }

    function destroy() {
      destroyed = true;
      events.clear();
      clearPlaybackIntent();
    }

    return { sync: syncStreamControls, destroy };
  }

  globalThis.StreamCropPlaybackControls = Object.freeze({ create });
})();
