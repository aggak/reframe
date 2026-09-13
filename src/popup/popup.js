const core = globalThis.StreamCropCore;
const language = core.resolveUILanguage(
  chrome.i18n?.getUILanguage?.() ?? navigator.language
);
const t = core.createTranslator(language);

const popup = document.querySelector(".popup");
const statusPanel = document.querySelector(".status");
const title = document.querySelector("#popup-title");
const description = document.querySelector("#popup-description");
const openActions = document.querySelector("#popup-actions");
const openTwitch = document.querySelector("#open-twitch");
const retryOpen = document.querySelector("#retry-open");
document.documentElement.lang = language;
document.title = t("Reframe");
document.querySelector("#extension-name").textContent = t("Reframe");
openTwitch.textContent = t("Open Twitch");
retryOpen.textContent = t("Try again");
function setStatusState(state, titleText, descriptionText) {
  popup.setAttribute("aria-busy", String(state === "loading"));
  statusPanel.hidden = false;
  statusPanel.dataset.state = state;
  title.textContent = titleText;
  description.textContent = descriptionText;
  retryOpen.disabled = state === "loading";
}

// Retry keeps its own controls in place so the popup does not collapse under the pointer.
function setLoadingState() {
  const actionsHadFocus = openActions.contains(document.activeElement);
  if (!openActions.hidden) {
    statusPanel.style.minBlockSize = `${statusPanel.getBoundingClientRect().height}px`;
  }
  setStatusState(
    "loading",
    t("Opening Reframe"),
    t("Opening the menu over the video.")
  );
  if (actionsHadFocus) statusPanel.focus({ preventScroll: true });
}

function setErrorState() {
  statusPanel.style.minBlockSize = "";
  setStatusState(
    "error",
    t("Open a Twitch stream"),
    t("Wait for the video to load before opening Reframe.")
  );
  openActions.hidden = false;
  openTwitch.focus({ preventScroll: true });
}

async function openExtension() {
  setLoadingState();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Number.isInteger(tab?.id)) {
      setErrorState();
      return;
    }

    const response = await chrome.runtime.sendMessage({
      type: "open-crop-in-tab",
      tabId: tab.id
    });
    if (response?.ok === true) {
      window.close();
      return;
    }
  } catch {
    // Show recovery actions without exposing internal Chrome errors.
  }
  setErrorState();
}

retryOpen.addEventListener("click", () => { void openExtension(); });

void openExtension();
