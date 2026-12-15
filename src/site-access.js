(() => {
  if (globalThis.StreamCropSiteAccess || !globalThis.StreamCropSites) return;

  const optionalSites = Object.freeze(
    globalThis.StreamCropSites.sites.filter((site) => site.optionalOrigins)
  );

  async function hasAccess(site) {
    if (!site?.optionalOrigins) return Boolean(site);
    try {
      return await chrome.permissions.contains({ origins: [...site.optionalOrigins] });
    } catch {
      return null;
    }
  }

  async function getMissingSites() {
    const missing = [];
    for (const site of optionalSites) {
      if (await hasAccess(site) === false) missing.push(site);
    }
    return missing;
  }

  function request(site) {
    let pending;
    try {
      pending = chrome.permissions.request({ origins: [...site.optionalOrigins] });
    } catch {
      return Promise.resolve(false);
    }
    return Promise.resolve(pending).then((granted) => granted === true, () => false);
  }

  function remove(site) {
    let pending;
    try {
      pending = chrome.permissions.remove({ origins: [...site.optionalOrigins] });
    } catch {
      return Promise.resolve(false);
    }
    return Promise.resolve(pending).then((removed) => removed === true, () => false);
  }

  function createButton(site, { t, className = "button secondary", onClick }) {
    const button = document.createElement("button");
    button.className = className;
    button.type = "button";
    button.dataset.site = site.id;
    button.textContent = t("Allow {site}", { site: site.brand });
    button.addEventListener("click", () => onClick(site, button));
    return button;
  }

  function onChange(listener) {
    chrome.permissions.onAdded.addListener(listener);
    chrome.permissions.onRemoved.addListener(listener);
  }

  globalThis.StreamCropSiteAccess = Object.freeze({
    optionalSites,
    hasAccess,
    getMissingSites,
    request,
    remove,
    createButton,
    onChange
  });
})();
