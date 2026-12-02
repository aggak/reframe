import time

from harness import ROOT, check, e2e, profile_store, wait_until
from test_crop import drag

MENU = f"{ROOT} [data-stream-crop-control-panel]"
NAME_INPUT = "#__stream_crop_root_menu_profile-name"
EDITOR = f"{ROOT}[data-stream-crop-frame-editor]"
SAVE_IN_EDITOR = f"{EDITOR} [data-stream-crop-button=\"primary\"]"


def menu_message(env):
    return env.js("document.querySelector('#__stream_crop_root_menu_profile-message')?.textContent ?? ''")


def submit_new_profile(env, name):
    env.open_menu_view("profiles")
    env.click(f"{MENU} [data-stream-crop-menu-action=\"new-profile\"]")
    env.pg.fill(NAME_INPUT, name)
    env.click(f"{MENU} [data-stream-crop-menu-action=\"save-profile\"]")


def wait_stable(probe, quiet=0.4, timeout=5.0):
    value = probe()
    stable_since = time.monotonic()
    deadline = stable_since + timeout
    while time.monotonic() < deadline:
        time.sleep(0.05)
        current = probe()
        if current != value:
            value, stable_since = current, time.monotonic()
        elif time.monotonic() - stable_since >= quiet:
            return value
    raise AssertionError(f"value kept changing: {value!r}")


def profile_names(store):
    return [profile["name"] for profile in store["profiles"]]


@e2e
def creates_profile_from_menu(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    submit_new_profile(env, "Two")
    env.pg.wait_for_selector(EDITOR)
    drag(env, (0.5, 0.5), (0.9, 0.9))
    wait_until(lambda: env.js(f"document.querySelector('{SAVE_IN_EDITOR}')?.disabled === false"),
               "Save is not ready for the new profile")
    env.click(SAVE_IN_EDITOR)
    env.pg.wait_for_selector(f"{ROOT} [data-stream-crop-layout-toggle]", state="attached")
    store = wait_until(lambda: (s := env.stored()) and len(s["profiles"]) == 2 and s,
                       "the new profile was not saved")
    check(profile_names(store) == ["One", "Two"], f"unexpected profiles {profile_names(store)}")
    new = store["profiles"][1]
    check(store["activeProfileId"] == new["id"], "the new profile should be active")
    check(new["shortcutSlot"] == 2, f"the new profile should get shortcut 2, got {new['shortcutSlot']}")


@e2e
def rejects_duplicate_profile_name(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    submit_new_profile(env, " one ")
    wait_until(lambda: menu_message(env) == "That profile name is already in use.",
               "the duplicate name was not rejected")
    check(not env.exists(EDITOR), "a duplicate name should not open the editor")
    check(profile_names(env.stored()) == ["One"], "the profiles should not change")


@e2e
def cancelling_new_profile_crop_keeps_profiles(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    submit_new_profile(env, "Two")
    env.pg.wait_for_selector(EDITOR)
    env.pg.keyboard.press("Escape")
    env.pg.wait_for_selector(f"{ROOT} [data-stream-crop-layout-toggle]", state="attached")
    time.sleep(0.3)
    check(profile_names(env.stored()) == ["One"], "cancelling should not save the new profile")


@e2e
def switching_profile_with_keyboard_keeps_focus_and_saves(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.open_crop()
    env.js("document.querySelector('[data-stream-crop-profile-switcher] input:checked').focus()")
    env.pg.keyboard.press("ArrowDown")
    wait_until(lambda: env.stored()["activeProfileId"] == "p2", "the selected profile was not saved")
    focused = env.active_element()
    check(focused["tag"] == "INPUT" and focused["value"] == "p2", f"focus should stay on the radio, got {focused}")
    checked = env.js("document.querySelector('[data-stream-crop-profile-switcher] input:checked')?.value")
    check(checked == "p2", f"profile p2 should be checked, got {checked}")


@e2e
def deleting_profile_can_be_undone(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.open_crop()
    env.open_menu_view("profiles")
    env.click(f"{MENU} [data-stream-crop-menu-action=\"delete-profile\"]")
    wait_until(lambda: profile_names(env.stored()) == ["Two"], "the active profile was not deleted")
    wait_until(lambda: env.js("document.querySelector('[data-stream-crop-feedback]').dataset.streamCropVisible") == "true",
               "the deletion notice did not appear")
    env.click("[data-stream-crop-feedback-action]")
    wait_until(lambda: profile_names(env.stored()) == ["One", "Two"], "Undo did not restore the profile")
    wait_until(lambda: env.js("document.querySelector('[data-stream-crop-feedback-message]').textContent")
               == "Profile restored", "the restored notice did not appear")


@e2e
def deletion_notice_hides_after_eight_seconds(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.open_crop()
    response = env.send({"type": "delete-profile", "profileId": "p2"})
    check(response.get("ok") is True, f"delete-profile failed: {response}")
    visible = "document.querySelector('[data-stream-crop-feedback]').dataset.streamCropVisible"
    shown_at = time.monotonic()
    wait_until(lambda: env.js(visible) == "true", "the deletion notice did not appear")
    time.sleep(5)
    check(env.js(visible) == "true", "the notice should stay long enough to undo")
    wait_until(lambda: env.js(visible) == "false", "the deletion notice never hid", timeout=8)
    check(time.monotonic() - shown_at >= 7.5, "the notice hid too early")


@e2e
def last_profile_cannot_be_deleted(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    response = env.send({"type": "delete-profile", "profileId": "p1"})
    check(response == {"ok": False, "reason": "last-profile"}, f"unexpected response {response}")
    env.open_menu_view("profiles")
    hidden = env.js(f"document.querySelector('{MENU} [data-stream-crop-menu-action=\"delete-profile\"]').hidden")
    check(hidden, "the delete button should be hidden for the last profile")


@e2e
def shortcut_selects_profile_while_open(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.open_crop()
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 2})
    wait_until(lambda: env.stored()["activeProfileId"] == "p2", "shortcut 2 did not select profile Two")
    wait_until(lambda: env.toast() == "Profile Two selected", "the shortcut notice did not appear")


@e2e
def shortcut_opens_reframe_with_that_profile(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 2})
    env.pg.wait_for_selector(f"{ROOT} [data-stream-crop-layout-toggle]", state="attached")
    wait_until(lambda: env.stored()["activeProfileId"] == "p2", "shortcut 2 did not save profile Two")
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "there should be one Reframe overlay")
    check(not env.menu_open(), "a profile shortcut should not open the menu")


@e2e
def shortcut_without_profile_explains_why(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 3})
    wait_until(lambda: env.toast() == "No profile on this channel uses shortcut 3.", "no explanation for shortcut 3")
    check(env.stored()["activeProfileId"] == "p1", "the active profile should not change")


@e2e
def shortcut_on_channel_without_profiles_explains_why(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch("/canalb")
    env.open_crop(expect="empty")
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 1})
    wait_until(lambda: env.toast() == "No profile on this channel uses shortcut 1.",
               "no explanation for a shortcut on a channel without profiles")


@e2e
def shortcut_list_refreshes_when_tab_becomes_visible(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.sw.evaluate("""() => { self.__shortcutRequests = 0; chrome.runtime.onMessage.addListener((m) => {
      if (m?.type === 'get-profile-shortcuts') self.__shortcutRequests++; }); }""")
    env.open_crop()
    env.open_menu_view("profiles")
    label = f"document.querySelector('{MENU} [data-stream-crop-menu-action=\"profile-shortcut\"]').textContent"
    wait_until(lambda: "Checking" not in env.js(label) and env.sw.evaluate("self.__shortcutRequests") >= 1,
               "the profiles view did not load the shortcuts")
    before = wait_stable(lambda: env.sw.evaluate("self.__shortcutRequests"))
    env.js("document.dispatchEvent(new Event('visibilitychange'))")
    wait_until(lambda: env.sw.evaluate("self.__shortcutRequests") == before + 1,
               "the shortcuts were not reloaded when the tab became visible")


@e2e
def shortcut_settings_open_after_arriving_from_home(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    page = env.open_twitch("/directory")
    page.evaluate("window.__goto('/canala', false)")
    env.open_crop()
    env.open_menu_view("profiles")
    env.sw.evaluate("""() => { self.__createdTabs = []; const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = (options) => { self.__createdTabs.push(options.url); return create(options); }; }""")
    env.click(f"{MENU} [data-stream-crop-menu-action=\"profile-shortcut\"]")
    wait_until(lambda: env.sw.evaluate("self.__createdTabs") == ["chrome://extensions/shortcuts"],
               "the Chrome shortcut settings did not open")
    wait_until(lambda: env.sw.evaluate("chrome.tabs.query({}).then(tabs => tabs.length)") == 2,
               "no tab was opened for the shortcut settings")
    check(menu_message(env) == "", f"unexpected error {menu_message(env)!r}")


@e2e
def renames_profile_from_menu(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.open_crop()
    env.open_menu_view("profiles")
    check(env.js(f"document.querySelector('{NAME_INPUT}').value") == "One", "the name field should show the active profile")
    for name, error in (("  ", "Enter a profile name."), ("two", "That profile name is already in use.")):
        env.pg.fill(NAME_INPUT, name)
        env.click(f"{MENU} [data-stream-crop-menu-action=\"save-profile\"]")
        wait_until(lambda: menu_message(env) == error, f"renaming to {name!r} was not rejected")
    env.pg.fill(NAME_INPUT, "  Main   cam ")
    env.click(f"{MENU} [data-stream-crop-menu-action=\"save-profile\"]")
    wait_until(lambda: profile_names(env.stored()) == ["Main cam", "Two"], "the new name was not saved")
    wait_until(lambda: menu_message(env) == "Profile renamed", "the rename was not confirmed")
    labels = env.js("[...document.querySelectorAll('[data-stream-crop-profile-switcher] label')].map(l => l.textContent.trim())")
    check(any("Main cam" in label for label in labels), f"the profile switcher kept the old name: {labels}")
    check(env.stored()["activeProfileId"] == "p1", "renaming should not change the active profile")
