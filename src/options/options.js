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
const siteRetry = document.querySelector("#site-settings-retry");
siteRetry.textContent = t("Try again");
siteRetry.addEventListener("click", () => {
  siteFeedback.textContent = "";
  void refreshSiteAccess();
});
document.querySelector("#site-settings-title").textContent = t("Site access");

let refreshVersion = 0;
const siteRows = access.optionalSites.map((site) => {
  const row = document.createElement("li");
  const name = document.createElement("span");
  name.textContent = site.brand;
  name.translate = false;
  const status = document.createElement("span");
  status.className = "site-row";
  status.tabIndex = -1;
  status.setAttribute("role", "status");
  const statusText = document.createElement("span");
  statusText.className = "site-row-detail";
  statusText.textContent = t("Checking access…");
  status.setAttribute("aria-label", `${site.brand}: ${statusText.textContent}`);
  status.append(name.cloneNode(true), statusText);
  const button = access.createButton(site, { t, className: "button site-row", onClick: allowSite });
  button.ariaLabel = button.textContent;
  const action = document.createElement("span");
  action.className = "site-row-detail";
  action.textContent = t("Allow");
  button.replaceChildren(name, action);
  button.hidden = true;
  row.append(status, button);
  siteSettingsList.append(row);
  return { site, status, statusText, button };
});

async function refreshSiteAccess() {
  const version = ++refreshVersion;
  const results = await Promise.all(siteRows.map(({ site }) => access.hasAccess(site)));
  if (version !== refreshVersion) return;
  const retryHadFocus = document.activeElement === siteRetry;
  siteRetry.hidden = !results.includes(null);
  for (const [index, { site, status, statusText, button }] of siteRows.entries()) {
    const allowed = results[index];
    const focused = document.activeElement === button;
    statusText.textContent = allowed === null ? t("Could not check access") : t("Ready to use");
    status.setAttribute("aria-label", `${site.brand}: ${statusText.textContent}`);
    status.hidden = allowed === false;
    button.hidden = allowed !== false;
    if (focused && button.hidden) status.focus({ preventScroll: true });
  }
  if (retryHadFocus && siteRetry.hidden) {
    const target = siteRows.find(({ button }) => !button.hidden)?.button
      ?? siteRows.find(({ status }) => !status.hidden)?.status;
    target?.focus({ preventScroll: true });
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
