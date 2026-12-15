const core = globalThis.StreamCropCore;
const access = globalThis.StreamCropSiteAccess;
const language = core.resolveUILanguage(
  chrome.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);
const list = document.querySelector("#sites");
const siteFeedback = document.querySelector("#site-access-feedback");
const siteRetry = document.querySelector("#site-access-retry");
siteRetry.textContent = t("Try again");
siteRetry.addEventListener("click", () => {
  siteFeedback.textContent = "";
  void refresh();
});

document.documentElement.lang = language;
document.title = t("Welcome to Reframe");
document.querySelector("#extension-name").textContent = t("Reframe");
document.querySelector("#welcome-title").textContent = t("Welcome to Reframe");
document.querySelector("#welcome-description").textContent = t("Enlarge the part of a stream or video you want to follow.");
document.querySelector("#sites-title").textContent = t("Where it works");
document.querySelector("#pin-title").textContent = t("Keep Reframe at hand");
document.querySelector("#pin-description").textContent = t(
  "Chrome keeps new extensions in the puzzle piece menu next to the address bar. Open it and click the pin beside Reframe to keep its icon on the toolbar."
);

let refreshVersion = 0;

const rows = globalThis.StreamCropSites.sites.map((site) => {
  const item = document.createElement("li");
  item.className = "site";
  item.dataset.site = site.id;
  const name = document.createElement("span");
  name.className = "site-name";
  name.translate = false;
  name.textContent = site.brand;
  const state = document.createElement("span");
  state.className = "site-state";
  state.tabIndex = -1;
  state.setAttribute("role", "status");
  const stateName = document.createElement("span");
  stateName.className = "visually-hidden";
  stateName.textContent = `${site.brand}: `;
  const stateText = document.createElement("span");
  stateText.className = "site-state-text";
  state.append(stateName, stateText);
  const copy = document.createElement("span");
  copy.className = "site-copy";
  copy.append(name, state);
  item.append(copy);
  let button = null;
  if (site.optionalOrigins) {
    button = access.createButton(site, { t, className: "button primary", onClick: allowSite });
    button.hidden = true;
    item.append(button);
  }
  list.append(item);
  return { site, item, state, stateText, button };
});

function setRow(row, allowed, failed = false) {
  row.item.dataset.state = failed ? "error" : allowed === null ? "checking" : allowed ? "allowed" : "missing";
  row.stateText.textContent = failed
    ? t("Could not check access")
    : allowed === null
      ? t("Checking access…")
      : allowed
        ? t("Ready to use")
        : t("Needs your permission");
  if (!row.button) return;
  const hadFocus = document.activeElement === row.button;
  row.button.hidden = allowed !== false;
  if (hadFocus && row.button.hidden) row.state.focus({ preventScroll: true });
}

async function refresh() {
  refreshVersion += 1;
  const version = refreshVersion;
  const results = await Promise.all(rows.map((row) => access.hasAccess(row.site)));
  if (version !== refreshVersion) return;
  const retryHadFocus = document.activeElement === siteRetry;
  siteRetry.hidden = !results.includes(null);
  if (rows.every((row, index) => !row.site.optionalOrigins || results[index] === true)) siteFeedback.textContent = "";
  rows.forEach((row, index) => setRow(row, results[index], results[index] === null && Boolean(row.site.optionalOrigins)));
  if (retryHadFocus && siteRetry.hidden) {
    const target = rows.find((row) => row.button && !row.button.hidden)?.button
      ?? rows.find((row) => !row.state.hidden)?.state;
    target?.focus({ preventScroll: true });
  }
}

async function allowSite(site, button) {
  if (button.dataset.pending === "true") return;
  button.dataset.pending = "true";
  button.setAttribute("aria-busy", "true");
  button.setAttribute("aria-disabled", "true");
  siteFeedback.textContent = "";
  try {
    const granted = await access.request(site);
    await refresh();
    siteFeedback.textContent = granted
      ? ""
      : t("Without access to {site}, Reframe cannot enlarge its videos.", { site: site.brand });
  } finally {
    delete button.dataset.pending;
    button.removeAttribute("aria-busy");
    button.removeAttribute("aria-disabled");
  }
}

for (const row of rows) setRow(row, row.site.optionalOrigins ? null : true);
access.onChange(() => {
  void refresh();
});
void refresh();
