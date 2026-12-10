(() => {
  if (globalThis.StreamCropPlayerButton || !globalThis.StreamCropSession) return;

  const BUTTON_ID = "reframe-player-button";
  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const STANDARD_ICON = {
    size: 24,
    stroke: 2,
    lens: "M16 10a6 6 0 1 1-12 0 6 6 0 1 1 12 0Z M14.25 14.25 20 20 M7.5 10h5",
    plus: " M10 7.5v5"
  };
  const TWITCH_ICON = {
    size: 20,
    stroke: 1.75,
    lens: "M13.75 8.5a5.25 5.25 0 1 1-10.5 0 5.25 5.25 0 1 1 10.5 0Z M12.25 12.25 17 17 M6.25 8.5h4.5",
    plus: " M8.5 6.25v4.5"
  };
  const SYNC_DELAY_MS = 150;
  const { t, getCurrentMode, onModeChange, getMenuState, onMenuStateChange } = globalThis.StreamCropSession;
  const { isCandidatePage } = globalThis.StreamCropVideo;
  const site = globalThis.StreamCropSites.getCurrentSite();
  const icon = site.id === "twitch" ? TWITCH_ICON : STANDARD_ICON;

  function findSlot(config, doc = document) {
    const bars = config.bar ? [...doc.querySelectorAll(config.bar)] : [doc];
    for (const scope of bars) {
      if (config.bar && site.isSecondaryVideo(scope)) continue;
      for (const selector of config.anchors) {
        for (const anchor of scope.querySelectorAll(selector)) {
          if (site.isSecondaryVideo(anchor)) continue;
          const bar = config.bar ? scope : anchor.parentElement;
          if (!bar) continue;
          let slot = anchor;
          while (slot.parentElement && slot.parentElement !== bar) slot = slot.parentElement;
          if (slot.parentElement === bar) return { bar, slot, anchor };
        }
      }
    }
    return null;
  }

  function copyClass(source, target) {
    const className = source.getAttribute("class");
    if (className) target.setAttribute("class", className);
  }

  function shallowCopy(element) {
    const copy = document.createElement(element.localName === "button" ? "div" : element.localName);
    copyClass(element, copy);
    return copy;
  }

  function createIcon(reference) {
    const svg = document.createElementNS(SVG_NAMESPACE, "svg");
    if (reference) copyClass(reference, svg);
    const width = reference?.getAttribute("width") ?? String(icon.size);
    const height = reference?.getAttribute("height") ?? String(icon.size);
    svg.setAttribute("viewBox", `0 0 ${icon.size} ${icon.size}`);
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.style.setProperty("pointer-events", "none");
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.style.setProperty("fill", "none");
    path.style.setProperty("stroke", "currentColor");
    path.setAttribute("stroke-width", site.id === "kick" ? "2.25" : String(icon.stroke));
    path.setAttribute("stroke-linecap", "round");
    svg.append(path);
    return svg;
  }

  function setZoomedRegionVisible(button, visible) {
    const label = t(visible ? "Show full stream" : "Show zoomed region");
    button.querySelector("svg path").setAttribute("d", icon.lens + (visible ? "" : icon.plus));
    button.setAttribute("aria-pressed", String(visible));
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  function createButton(config, { slot, anchor }, onActivate) {
    const button = document.createElement("button");
    button.type = "button";
    if (config.buttonClass) button.className = config.buttonClass;
    else copyClass(anchor, button);
    button.dataset.streamCropPlayerButton = "";

    const referenceIcon = anchor.querySelector("svg");
    let iconParent = button;
    if (!config.buttonClass && referenceIcon) {
      const chain = [];
      for (let node = referenceIcon.parentElement; node && node !== anchor; node = node.parentElement) {
        chain.unshift(node);
      }
      for (const node of chain) {
        const copy = shallowCopy(node);
        iconParent.append(copy);
        iconParent = copy;
      }
    }
    iconParent.append(createIcon(referenceIcon));
    setZoomedRegionVisible(button, false);

    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onActivate();
    });

    if (slot === anchor) {
      button.id = BUTTON_ID;
      return button;
    }
    const wrappers = [];
    for (let node = anchor.parentElement; node && node !== slot.parentElement; node = node.parentElement) {
      wrappers.unshift(node);
    }
    const outer = shallowCopy(wrappers[0]);
    outer.id = BUTTON_ID;
    let parent = outer;
    for (const node of wrappers.slice(1)) {
      const copy = shallowCopy(node);
      parent.append(copy);
      parent = copy;
    }
    parent.append(button);
    return outer;
  }

  let created = false;

  function create() {
    const config = site.playerButton;
    if (!config || created) return;
    created = true;
    let element = null;
    let nextSlot = null;
    let timer;
    const tip = globalThis.StreamCropPlayerTip?.create({
      getButton: () => (getCurrentMode() ? null : document.getElementById(BUTTON_ID))
    });

    let shownState = null;

    function getButtonState() {
      if (!isCandidatePage()) return null;
      if (!getCurrentMode()) return "closed";
      const state = getMenuState();
      if (state.view !== "crop" || state.suspended || state.adBreak) return null;
      if (state.manualStream) return "stream";
      return state.streamVisible ? null : "region";
    }

    function activate() {
      tip?.markSeen();
      const mode = getCurrentMode();
      if (!mode) {
        try {
          void chrome.runtime.sendMessage({ type: "open-crop-from-player" }).catch(() => {});
        } catch {}
        return;
      }
      const buttonState = getButtonState();
      const command = buttonState === "region" ? "show-stream"
        : buttonState === "stream" ? "return-to-crop" : null;
      if (!command || !mode.runMenuCommand) return;
      void Promise.resolve()
        .then(() => mode.runMenuCommand({ command, keepFocus: true }))
        .catch(() => {});
    }

    function showState(buttonState) {
      if (shownState === buttonState) return;
      shownState = buttonState;
      const button = element?.matches("button") ? element : element?.querySelector("button");
      if (button) setZoomedRegionVisible(button, buttonState === "region");
    }

    function remove() {
      element?.remove();
      element = null;
      nextSlot = null;
      shownState = null;
    }

    function sync() {
      clearTimeout(timer);
      timer = undefined;
      const buttonState = getButtonState();
      if (!buttonState) {
        remove();
        return;
      }
      if (element?.isConnected && element.nextElementSibling === nextSlot) {
        showState(buttonState);
        return;
      }
      const slotInfo = findSlot(config);
      if (!slotInfo) {
        if (element && !element.isConnected) element = null;
        return;
      }
      const { bar, slot } = slotInfo;
      nextSlot = slot;
      if (!(element?.isConnected && element.parentElement === bar && element.nextElementSibling === slot)) {
        const stale = document.getElementById(BUTTON_ID);
        if (stale && stale !== element) stale.remove();
        if (!element?.isConnected) {
          element = createButton(config, slotInfo, activate);
          shownState = null;
        }
        bar.insertBefore(element, slot);
      }
      showState(buttonState);
    }

    function scheduleSync() {
      if (timer !== undefined) return;
      timer = setTimeout(sync, SYNC_DELAY_MS);
    }

    function onMutations() {
      if (!getButtonState()) return;
      if (element?.isConnected && element.nextElementSibling === nextSlot) return;
      scheduleSync();
    }

    new MutationObserver(onMutations).observe(document.documentElement, { childList: true, subtree: true });
    onModeChange(sync);
    onMenuStateChange(sync);
    globalThis.navigation?.addEventListener?.("navigatesuccess", scheduleSync);
    window.addEventListener("popstate", scheduleSync);
    sync();
  }

  globalThis.StreamCropPlayerButton = Object.freeze({ create, setZoomedRegionVisible });
})();
