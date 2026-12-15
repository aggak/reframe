(() => {
  if (globalThis.StreamCropPlayerButton || !globalThis.StreamCropSession) return;

  const BUTTON_ID = "reframe-player-button";
  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const STANDARD_ICON = {
    size: 24,
    stroke: 2,
    path: "M3 9V5a2 2 0 0 1 2-2h4 M21 15v4a2 2 0 0 1-2 2h-4 M10 9h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z"
  };
  const TWITCH_ICON = {
    size: 20,
    stroke: 1.75,
    path: "M2.5 7.5v-3a2 2 0 0 1 2-2h3 M17.5 12.5v3a2 2 0 0 1-2 2h-3 M8.5 7.5h3a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z"
  };
  const SYNC_DELAY_MS = 150;
  const { t, getCurrentMode } = globalThis.StreamCropSession;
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

  function copyVisualAttributes(config, source, target) {
    for (const name of config.visualAttributes ?? []) {
      const value = source.getAttribute(name);
      if (value !== null) target.setAttribute(name, value);
    }
  }

  function findStyleReference(config, { bar, anchor }) {
    for (const selector of config.styleAnchors ?? []) {
      if (anchor.matches(selector)) return anchor;
      for (const candidate of bar.querySelectorAll(selector)) {
        if (!site.isSecondaryVideo(candidate)) return candidate;
      }
    }
    return anchor;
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
    path.setAttribute("d", icon.path);
    path.style.setProperty("fill", "none");
    path.style.setProperty("stroke", "currentColor");
    path.setAttribute("stroke-width", site.id === "kick" ? "2.25" : String(icon.stroke));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    return svg;
  }

  function createButton(config, slotInfo, onActivate) {
    const { slot, anchor } = slotInfo;
    const reference = findStyleReference(config, slotInfo);
    const button = document.createElement("button");
    const label = t("Open Reframe menu");
    button.type = "button";
    if (config.buttonClass) button.className = config.buttonClass;
    else {
      copyClass(reference, button);
      copyVisualAttributes(config, reference, button);
    }
    button.dataset.streamCropPlayerButton = "";
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.title = label;

    const referenceIcon = reference.querySelector("svg");
    let iconParent = button;
    if (!config.buttonClass && referenceIcon) {
      const chain = [];
      for (let node = referenceIcon.parentElement; node && node !== reference; node = node.parentElement) {
        chain.unshift(node);
      }
      for (const node of chain) {
        const copy = shallowCopy(node);
        iconParent.append(copy);
        iconParent = copy;
      }
    }
    iconParent.append(createIcon(referenceIcon));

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
    if (!config || created) return () => {};
    created = true;
    let destroyed = false;
    let element = null;
    let nextSlot = null;
    let timer;
    let lastUrl = location.href;
    const playerMenu = globalThis.StreamCropPlayerMenu?.create({
      getButton: () => document.getElementById(BUTTON_ID)
    });
    const tip = globalThis.StreamCropPlayerTip?.create({
      getButton: () => (getCurrentMode() || playerMenu?.isOpen() ? null : document.getElementById(BUTTON_ID))
    });

    function activate() {
      if (destroyed) return;
      tip?.markSeen();
      playerMenu?.toggle();
    }

    function remove() {
      playerMenu?.close({ restoreFocus: false });
      element?.remove();
      element = null;
      nextSlot = null;
    }

    function sync() {
      clearTimeout(timer);
      timer = undefined;
      if (destroyed) return;
      if (!isCandidatePage()) {
        remove();
        return;
      }
      const replaced = Boolean(element && !element.isConnected);
      if (replaced) element = null;
      placeButton();
      if (replaced) playerMenu?.close();
    }

    function placeButton() {
      if (element?.isConnected && element.nextElementSibling === nextSlot) return;
      const slotInfo = findSlot(config);
      if (!slotInfo) return;
      const { bar, slot } = slotInfo;
      nextSlot = slot;
      if (!(element?.isConnected && element.parentElement === bar && element.nextElementSibling === slot)) {
        const stale = document.getElementById(BUTTON_ID);
        if (stale && stale !== element) stale.remove();
        if (!element?.isConnected) element = createButton(config, slotInfo, activate);
        bar.insertBefore(element, slot);
        playerMenu?.syncButtonState();
      }
    }

    function scheduleSync() {
      if (destroyed || timer !== undefined) return;
      timer = setTimeout(sync, SYNC_DELAY_MS);
    }

    function onNavigation() {
      if (destroyed) return;
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        playerMenu?.close();
      }
      scheduleSync();
    }

    function onMutations() {
      if (destroyed || !isCandidatePage()) return;
      if (location.href !== lastUrl) onNavigation();
      if (element?.isConnected && element.nextElementSibling === nextSlot) return;
      if (site.id === "kick") sync();
      else scheduleSync();
    }

    const observer = new MutationObserver(onMutations);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    globalThis.navigation?.addEventListener?.("navigatesuccess", onNavigation);
    window.addEventListener("popstate", onNavigation);
    window.addEventListener("hashchange", onNavigation);
    sync();

    return function destroy() {
      if (destroyed) return;
      destroyed = true;
      created = false;
      clearTimeout(timer);
      timer = undefined;
      observer.disconnect();
      globalThis.navigation?.removeEventListener?.("navigatesuccess", onNavigation);
      window.removeEventListener("popstate", onNavigation);
      window.removeEventListener("hashchange", onNavigation);
      tip?.destroy?.();
      playerMenu?.destroy?.();
      remove();
      document.getElementById(BUTTON_ID)?.remove();
    };
  }

  globalThis.StreamCropPlayerButton = Object.freeze({ create });
})();
