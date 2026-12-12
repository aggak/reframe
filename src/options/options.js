const core = globalThis.StreamCropCore;
const language = core.resolveUILanguage(
  chrome.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);

document.querySelector("#delete-all").prepend(globalThis.StreamCropUI.createIcon("trash"));

document.documentElement.lang = language;
document.title = t("Extension settings");
document.querySelector("#extension-name").textContent = t("Reframe");
document.querySelector("#privacy-notice").textContent = t("Profiles and preferences are saved on this device.");
globalThis.StreamCropSettings.create({
  elements: {
    settingsTitle: document.querySelector("#settings-title"),
    dataTitle: document.querySelector("#data-title"),
    summary: document.querySelector("#data-summary"),
    deleteAll: document.querySelector("#delete-all"),
    retry: document.querySelector("#retry"),
    confirmPanel: document.querySelector("#confirm"),
    confirmTitle: document.querySelector("#confirm-title"),
    confirmDescription: document.querySelector("#confirm-description"),
    cancelDelete: document.querySelector("#cancel-delete"),
    acceptDelete: document.querySelector("#accept-delete"),
  },
  t
});

const access = globalThis.StreamCropSiteAccess;
const siteSettingsList = document.querySelector("#site-settings-list");
const siteFeedback = document.querySelector("#site-settings-feedback");
document.querySelector("#site-settings-title").textContent = t("Site access");

let refreshVersion = 0;
const siteRows = access.optionalSites.map((site) => {
  const row = document.createElement("li");
  const name = document.createElement("span");
  name.textContent = site.brand;
  name.translate = false;
  const status = document.createElement("span");
  status.tabIndex = -1;
  status.setAttribute("role", "status");
  status.textContent = t("Checking access…");
  status.setAttribute("aria-label", `${site.brand}: ${status.textContent}`);
  const button = access.createButton(site, { t, onClick: allowSite });
  button.hidden = true;
  row.append(name, status, button);
  siteSettingsList.append(row);
  return { site, status, button };
});

async function refreshSiteAccess() {
  const version = ++refreshVersion;
  const results = await Promise.all(siteRows.map(({ site }) => access.hasAccess(site)));
  if (version !== refreshVersion) return;
  for (const [index, { site, status, button }] of siteRows.entries()) {
    const allowed = results[index];
    const focused = document.activeElement === button;
    status.textContent = allowed === null ? t("Checking access…") : t("Ready to use");
    status.setAttribute("aria-label", `${site.brand}: ${status.textContent}`);
    status.hidden = allowed === false;
    button.hidden = allowed !== false;
    if (focused && button.hidden) status.focus({ preventScroll: true });
  }
}

async function allowSite(site, button) {
  if (button.hasAttribute("aria-busy")) return;
  button.setAttribute("aria-busy", "true");
  button.setAttribute("aria-disabled", "true");
  siteFeedback.textContent = "";
  try {
    if (!await access.request(site)) {
      siteFeedback.textContent = t("Without access to {site}, Reframe cannot enlarge its videos.", { site: site.brand });
    }
    await refreshSiteAccess();
  } finally {
    button.removeAttribute("aria-busy");
    button.removeAttribute("aria-disabled");
  }
}

access.onChange(() => { void refreshSiteAccess(); });
void refreshSiteAccess();
