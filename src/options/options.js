const core = globalThis.StreamCropCore;
const language = core.resolveUILanguage(
  chrome.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);

document.documentElement.lang = language;
document.title = t("Extension settings");
document.querySelector("#extension-name").textContent = t("Reframe");
document.querySelector("#privacy-notice").textContent = t("Profiles and preferences are saved on this device.");
const settingsController = globalThis.StreamCropSettings.create({
  elements: {
    settingsTitle: document.querySelector("#settings-title"),
    autoClaim: document.querySelector("#channel-points-auto-claim"),
    autoClaimLabel: document.querySelector("#channel-points-label"),
    autoClaimStatus: document.querySelector("#channel-points-status"),
    retrySettings: document.querySelector("#retry-settings"),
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
