import time

from harness import CROP, EDITOR, ROOT, check, e2e, profile_store, wait_until
from test_crop import drag

NAME_INPUT = "#popup-menu [data-menu=\"profile-name\"]"
SAVE_IN_EDITOR = f"{EDITOR} [data-stream-crop-button=\"primary\"]"
HOME_PROFILE = "#popup-menu [data-menu=\"home-profile-switcher\"] input"


def open_profiles(env, names):
    env.seed({"__stream_crop_profile:canala": profile_store(names)})
    env.open_twitch()
    menu = env.open_menu()
    menu.show("profiles")
    return menu


def submit_new_profile(menu, name):
    menu.click("new-profile")
    menu.page.fill(NAME_INPUT, name)
    menu.click("save-profile")


def profile_names(store):
    return [profile["name"] for profile in store["profiles"]]


@e2e
def creates_profile_from_popup(env):
    menu = open_profiles(env, ["One"])
    check(menu.js("document.querySelector('#popup-context').textContent") == "1 of 3",
          "the profiles screen should count the profiles")
    submit_new_profile(menu, "Two")
    menu.wait_closed("the popup stayed open over the frame editor")
    env.pg.wait_for_selector(EDITOR)
    drag(env, (0.5, 0.5), (0.9, 0.9))
    wait_until(lambda: env.js(f"document.querySelector('{SAVE_IN_EDITOR}')?.disabled === false"),
               "Save is not ready for the new profile")
    env.click(SAVE_IN_EDITOR)
    env.pg.wait_for_selector(CROP, state="attached")
    store = wait_until(lambda: (s := env.stored()) and len(s["profiles"]) == 2 and s,
                       "the new profile was not saved")
    check(profile_names(store) == ["One", "Two"], f"unexpected profiles {profile_names(store)}")
    new = store["profiles"][1]
    check(store["activeProfileId"] == new["id"], "the new profile should be active")
    check(new["shortcutSlot"] == 2, f"the new profile should get shortcut 2, got {new['shortcutSlot']}")


@e2e
def rejects_duplicate_profile_name(env):
    menu = open_profiles(env, ["One"])
    submit_new_profile(menu, " one ")
    wait_until(lambda: menu.text("profile-message") == "That profile name is already in use.",
               "the duplicate name was not rejected")
    check(menu.send("create-profile", {"name": " one "}) == {"ok": False, "reason": "duplicate-name"},
          "the page should reject a duplicate name by itself")
    check(not env.exists(EDITOR), "a duplicate name should not open the editor")
    check(profile_names(env.stored()) == ["One"], "the profiles should not change")
    menu.page.keyboard.press("Escape")
    check(menu.view() == "profiles" and menu.hidden("cancel-profile"),
          "Escape should cancel the new profile and stay on the profiles screen")
    check(menu.js(f"document.querySelector('{NAME_INPUT}').value") == "One",
          "cancelling should bring back the active profile name")
    menu.page.keyboard.press("Escape")
    menu.wait_view("home", "Escape did not go back to the first screen")


@e2e
def cancelling_new_profile_crop_keeps_profiles(env):
    menu = open_profiles(env, ["One"])
    submit_new_profile(menu, "Two")
    env.pg.wait_for_selector(EDITOR)
    env.pg.keyboard.press("Escape")
    env.pg.wait_for_selector(CROP, state="attached")
    time.sleep(0.3)
    check(profile_names(env.stored()) == ["One"], "cancelling should not save the new profile")


@e2e
def switching_profile_with_keyboard_keeps_focus_and_saves(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    menu = env.open_menu()
    menu.js(f"document.querySelector('{HOME_PROFILE}:checked').focus()")
    menu.page.keyboard.press("ArrowRight")
    wait_until(lambda: env.stored()["activeProfileId"] == "p2", "the selected profile was not saved")
    focused = menu.js("({ tag: document.activeElement.tagName, value: document.activeElement.value })")
    check(focused == {"tag": "INPUT", "value": "p2"}, f"focus should stay on the profile, got {focused}")
    wait_until(lambda: menu.js(f"document.querySelector('{HOME_PROFILE}:checked')?.value") == "p2",
               "profile p2 should be checked")
    wait_until(lambda: menu.feedback() == "Profile selected", "the popup did not confirm the profile")
    check(env.page_feedback() is None, "the notice should not repeat over the video while the popup is open")


@e2e
def deleting_profile_can_be_undone(env):
    menu = open_profiles(env, ["One", "Two"])
    menu.click("delete-profile")
    wait_until(lambda: profile_names(env.stored()) == ["Two"], "the active profile was not deleted")
    wait_until(lambda: menu.feedback() == "Profile deleted", "the deletion notice did not appear")
    check(menu.js(f"document.querySelector('{NAME_INPUT}').value") == "Two",
          "the name field should follow the profile that became active")
    menu.click("feedback-action")
    wait_until(lambda: profile_names(env.stored()) == ["One", "Two"], "Undo did not restore the profile")
    wait_until(lambda: menu.feedback() == "Profile restored", "the restored notice did not appear")


@e2e
def deletion_notice_moves_to_the_page_when_popup_closes(env):
    menu = open_profiles(env, ["One", "Two"])
    menu.click("delete-profile")
    wait_until(lambda: menu.feedback() == "Profile deleted", "the deletion notice did not appear")
    check(env.page_feedback() is None, "the notice should not repeat over the video while the popup is open")
    menu.page.close()
    wait_until(lambda: env.page_feedback() == "Profile deleted", "the notice did not move to the page")
    env.click("[data-stream-crop-feedback-action]")
    wait_until(lambda: profile_names(env.stored()) == ["One", "Two"], "Undo on the page did not restore the profile")


@e2e
def deletion_notice_hides_after_eight_seconds(env):
    menu = open_profiles(env, ["One", "Two"])
    menu.click("delete-profile")
    shown_at = time.monotonic()
    wait_until(lambda: menu.feedback() == "Profile deleted", "the deletion notice did not appear")
    menu.page.locator(menu.control("feedback-action")).focus()
    time.sleep(5)
    check(menu.feedback() == "Profile deleted", "the notice should stay long enough to undo")
    wait_until(lambda: menu.feedback() is None, "the deletion notice never hid", timeout=8)
    check(time.monotonic() - shown_at >= 7.5, "the notice hid too early")
    check(menu.js("document.activeElement === document.querySelector('[data-menu=back]')"),
          "focus did not return to the profiles screen")


@e2e
def deletion_notice_expiry_preserves_focus_outside_the_notice(env):
    menu = open_profiles(env, ["One", "Two"])
    menu.click("delete-profile")
    wait_until(lambda: menu.feedback() == "Profile deleted", "the deletion notice did not appear")
    name_input = menu.page.locator(NAME_INPUT)
    name_input.focus()
    wait_until(lambda: menu.feedback() is None, "the deletion notice never hid", timeout=10)
    check(name_input.evaluate("input => document.activeElement === input"),
          "the notice stole focus from the profile name")


@e2e
def last_profile_cannot_be_deleted(env):
    menu = open_profiles(env, ["One"])
    check(menu.hidden("delete-profile"), "the delete button should be hidden for the last profile")
    response = menu.send("delete-profile", {"profileId": "p1"})
    check(response == {"ok": False, "reason": "last-profile"}, f"unexpected response {response}")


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
    env.pg.wait_for_selector(CROP, state="attached")
    wait_until(lambda: env.stored()["activeProfileId"] == "p2", "shortcut 2 did not save profile Two")
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "there should be one Reframe overlay")
    check(env.popup_contexts() == 0, "a profile shortcut should not open the popup")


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
    menu = env.open_menu(expect="empty")
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 1})
    wait_until(lambda: env.toast() == "No profile on this channel uses shortcut 1.",
               "no explanation for a shortcut on a channel without profiles")
    check(menu.view() == "empty", "the popup should keep asking for a frame")


@e2e
def profiles_screen_shows_the_shortcut_and_opens_its_settings(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    page = env.open_twitch("/directory")
    page.evaluate("window.__goto('/canala', false)")
    menu = env.open_menu()
    menu.show("profiles")
    label = wait_until(lambda: (text := menu.text("profile-shortcut")) and "Checking" not in text and text,
                       "the profiles screen did not load the shortcut")
    check(label.startswith("Shortcut 1: "), f"unexpected shortcut label {label!r}")
    menu.js("""() => { window.__createdTabs = []; const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = (options) => { window.__createdTabs.push(options.url); return create(options); }; }""")
    tabs = env.sw.evaluate("chrome.tabs.query({}).then(tabs => tabs.length)")
    menu.click("profile-shortcut")
    wait_until(lambda: menu.js("window.__createdTabs") == ["chrome://extensions/shortcuts"],
               "the Chrome shortcut settings did not open")
    wait_until(lambda: env.sw.evaluate("chrome.tabs.query({}).then(tabs => tabs.length)") == tabs + 1,
               "no tab was opened for the shortcut settings")
    check(menu.text("profile-message") == "", f"unexpected error {menu.text('profile-message')!r}")


@e2e
def renames_profile_from_popup(env):
    menu = open_profiles(env, ["One", "Two"])
    check(menu.js(f"document.querySelector('{NAME_INPUT}').value") == "One",
          "the name field should show the active profile")
    for name, error in (("  ", "Enter a profile name."), ("two", "That profile name is already in use.")):
        menu.page.fill(NAME_INPUT, name)
        menu.click("save-profile")
        wait_until(lambda: menu.text("profile-message") == error, f"renaming to {name!r} was not rejected")
    menu.page.fill(NAME_INPUT, "  Main   cam ")
    menu.click("save-profile")
    wait_until(lambda: profile_names(env.stored()) == ["Main cam", "Two"], "the new name was not saved")
    wait_until(lambda: menu.feedback() == "Profile renamed", "the rename was not confirmed")
    check(menu.js(f"document.querySelector('{NAME_INPUT}').value") == "Main cam",
          "the name field should show the saved name")
    labels = menu.js("[...document.querySelectorAll('#popup-menu [data-menu=\"profiles-profile-switcher\"] label')]"
                     ".map(l => l.textContent.trim())")
    check(labels == ["Main cam", "Two"], f"the profile switcher kept the old name: {labels}")
    check(env.stored()["activeProfileId"] == "p1", "renaming should not change the active profile")


@e2e
def profile_name_draft_and_error_are_reset_on_channel_change(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"]),
              "__stream_crop_profile:canalb": profile_store(["Bee"], auto_start=True)})
    env.open_twitch()
    menu = env.open_menu()
    menu.show("profiles")
    name_input = menu.page.locator(NAME_INPUT)
    name_input.fill("Two")
    name_input.press("Enter")
    wait_until(lambda: menu.text("profile-message") == "That profile name is already in use.",
               "the duplicate name was not rejected")
    env.js("document.getElementById('v').muted = false")
    wait_until(lambda: menu.page.locator(menu.control("mute")).get_attribute("aria-label") == "Mute stream",
               "the same profile did not receive a playback update")
    check(name_input.input_value() == "Two", "the playback update cleared the draft")
    env.js("window.__goto('/canalb', true)")
    wait_until(lambda: menu.view() == "profiles" and
               menu.js("document.querySelector('#popup-context').textContent") == "1 of 3",
               "the profiles screen did not load the new channel")
    check(name_input.input_value() == "Bee", "the draft carried over to the new channel")
    check(menu.text("profile-message") == "" and name_input.get_attribute("aria-invalid") is None,
          "the validation error carried over to the new channel")
    name_input.press("Enter")
    check(profile_names(env.stored("canalb")) == ["Bee"], "Enter saved the previous channel's draft")


@e2e
def storage_failure_on_profile_action_shows_only_the_page_feedback(env):
    menu = open_profiles(env, ["One", "Two"])
    env.in_content_script("""() => {
      chrome.storage.local.set = () => Promise.reject(new Error("storage failed"));
    }""")
    menu.click("auto-start")
    wait_until(lambda: menu.feedback() == "Could not save the automatic start setting.",
               "the page error banner did not appear for auto-start")
    check(menu.text("profile-message") == "",
          f"expected no duplicate form error for auto-start, got {menu.text('profile-message')!r}")
    menu.click("delete-profile")
    wait_until(lambda: menu.feedback() == "Could not save the profile changes.",
               "the page error banner did not appear for delete-profile")
    check(menu.text("profile-message") == "",
          f"expected no duplicate form error for delete-profile, got {menu.text('profile-message')!r}")


@e2e
def deleting_profile_from_keyboard_moves_focus_to_undo(env):
    menu = open_profiles(env, ["One", "Two"])
    delete_button = menu.page.locator(menu.control("delete-profile"))
    delete_button.focus()
    delete_button.press("Enter")
    wait_until(lambda: profile_names(env.stored()) == ["Two"], "the active profile was not deleted")
    wait_until(lambda: menu.feedback() == "Profile deleted", "the deletion notice did not appear")
    check(menu.hidden("delete-profile"), "the delete button should be hidden with one profile left")
    check(menu.js("document.activeElement === document.querySelector('[data-menu=feedback-action]')"),
          "focus did not move to the Undo button")


@e2e
def feedback_shows_undo_label_and_keeps_dismiss_icon_only(env):
    menu = open_profiles(env, ["One", "Two"])
    action_state = """() => {
      const button = document.querySelector('#popup-menu [data-menu="feedback-action"]');
      const label = button.querySelector('[data-stream-crop-button-label]');
      return {
        iconOnly: button.hasAttribute('data-stream-crop-icon-only'),
        labelHidden: label.hidden,
        labelText: label.textContent,
        title: button.getAttribute('title')
      };
    }"""
    menu.click("delete-profile")
    wait_until(lambda: menu.feedback() == "Profile deleted", "the deletion notice did not appear")
    undo_state = menu.js(action_state)
    check(undo_state == {"iconOnly": False, "labelHidden": False, "labelText": "Undo", "title": None},
          f"Undo button should show its label next to the icon, got {undo_state}")
    env.in_content_script("""() => {
      chrome.storage.local.set = () => Promise.reject(new Error("storage failed"));
    }""")
    menu.click("auto-start")
    wait_until(lambda: menu.feedback() == "Could not save the automatic start setting.",
               "the error notice did not appear")
    dismiss_state = menu.js(action_state)
    check(dismiss_state == {"iconOnly": True, "labelHidden": True, "labelText": "Dismiss", "title": "Dismiss"},
          f"Dismiss button should stay icon-only, got {dismiss_state}")


@e2e
def save_button_stays_disabled_until_profile_name_changes(env):
    menu = open_profiles(env, ["One", "Two"])
    save_disabled = ("document.querySelector('#popup-menu [data-menu=\"save-profile\"]')"
                     ".getAttribute('aria-disabled') === 'true'")
    check(menu.js(save_disabled) is True, "Save should start disabled when the name has not changed")
    menu.page.fill(NAME_INPUT, "  One  ")
    check(menu.js(save_disabled) is True, "Save should stay disabled for the same normalized name")
    menu.page.fill(NAME_INPUT, "Main cam")
    check(menu.js(save_disabled) is False, "Save should enable once the profile name changes")
    menu.page.fill(NAME_INPUT, "One")
    check(menu.js(save_disabled) is True, "Save should disable again when reverted to the current name")
    menu.page.fill(NAME_INPUT, "Main cam")
    menu.click("save-profile")
    wait_until(lambda: profile_names(env.stored()) == ["Main cam", "Two"], "the renamed profile was not saved")
    wait_until(lambda: menu.js(save_disabled) is True, "Save should disable again after saving the new name")
    env.in_content_script("""() => { const set = chrome.storage.local.set.bind(chrome.storage.local);
      chrome.storage.local.set = items => new Promise((resolve, reject) =>
        setTimeout(() => set(items).then(resolve, reject), 50)); }""")
    menu.page.fill(NAME_INPUT, "Main view")
    menu.page.focus('#popup-menu [data-menu="save-profile"]')
    menu.page.keyboard.press("Enter")
    wait_until(lambda: profile_names(env.stored()) == ["Main view", "Two"], "the keyboard rename was not saved")
    wait_until(lambda: menu.js(save_disabled) is True, "Save should be blocked after the keyboard rename")
    check(menu.js("document.activeElement.matches('#popup-menu [data-menu=\"save-profile\"]')"),
          "keyboard focus left Save after it became blocked")
    check(menu.js("getComputedStyle(document.activeElement).opacity") != "1", "blocked Save still looks enabled")
    menu.page.keyboard.press("Tab")
    wait_until(lambda: menu.js("document.querySelector('#popup-menu [data-menu=\"save-profile\"]').disabled"),
               "Save did not become disabled after losing focus")
    menu.click("new-profile")
    check(menu.js(save_disabled) is False, "Create should be enabled when creating a new profile")
