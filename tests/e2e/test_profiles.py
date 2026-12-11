import time

from harness import CROP, EDITOR, ROOT, check, e2e, profile_store, wait_until, with_language
from test_crop import drag

NAME_INPUT = "#popup-menu [data-menu=\"profile-name\"]"
SAVE_IN_EDITOR = f"{EDITOR} [data-stream-crop-button=\"primary\"]"
HOME_PROFILE = "#popup-menu [data-menu=\"home-profile-switcher\"] input"
PROFILE_TABS = "#popup-menu [data-menu=\"profiles-profile-switcher\"] label"
DELETE = "delete-profile"
TOAST_PLACE = """async () => { const toast = document.querySelector('[data-stream-crop-page-toast]');
  await Promise.all(toast.getAnimations().map(animation => animation.finished));
  const view = toast.closest('#__stream_crop_root')?.getBoundingClientRect();
  const [box, area] = [toast.getBoundingClientRect(), view ?? { left: 0, right: innerWidth, top: 0, bottom: innerHeight }];
  return { parent: toast.parentElement.id || toast.parentElement.tagName, width: area.right - area.left,
    fits: box.left >= area.left && box.right <= area.right && box.bottom < area.bottom
      && box.top > area.top && box.top - area.top <= 24
      && Math.abs(box.left + box.right - area.left - area.right) < 4 }; }"""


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


def announced(menu):
    return menu.text("live-status")


def undo_offered(menu):
    return menu.js("s => document.querySelector(s).dataset.undo === 'true'", menu.control(DELETE))


def focused(menu, hook):
    return menu.js("s => document.activeElement === document.querySelector(s)", menu.control(hook))


def wait_deleted(menu):
    wait_until(lambda: undo_offered(menu) and menu.text(DELETE) == "Undo", "Delete profile did not turn into Undo")
    check(announced(menu) == "Profile deleted", f"the deletion was not announced, got {announced(menu)!r}")
    check(menu.feedback() is None, "the deletion notice should not be a loose line in the popup")


def wait_restored(menu, env):
    wait_until(lambda: len(env.stored()["profiles"]) == 3, "Undo did not restore the profile")
    wait_until(lambda: announced(menu) == "Profile restored", "the restored profile was not announced")
    check(not undo_offered(menu) and menu.text(DELETE) == "Delete profile" and menu.feedback() is None,
          "the restored tab is the confirmation, and the button deletes again")


def following(menu, hook):
    return menu.js("s => document.querySelector(s)?.nextElementSibling?.dataset.menu ?? null", menu.control(hook))


@e2e
def creates_profile_from_popup(env):
    menu = open_profiles(env, ["One"])
    check(menu.js("document.querySelector('#popup-context').textContent") == "1 of 3",
          "the profiles screen should count the profiles")
    check(menu.js(f"document.querySelectorAll('{PROFILE_TABS}').length") == 1 and not menu.hidden("new-profile"),
          "a single profile should show its tab next to the + tab")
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
    menu.page.wait_for_selector('#popup-menu[aria-busy="false"]')
    check(announced(menu) == "", "the selected tab should confirm the profile without an announcement")
    check(menu.feedback() is None, "the selected tab is the confirmation, without a loose notice")
    check(env.page_feedback() is None, "the notice should not repeat over the video while the popup is open")


@e2e
def deleting_profile_can_be_undone(env):
    menu = open_profiles(env, ["One", "Two"])
    menu.click("delete-profile")
    wait_until(lambda: profile_names(env.stored()) == ["Two"], "the active profile was not deleted")
    wait_deleted(menu)
    check(menu.js(f"document.querySelector('{NAME_INPUT}').value") == "Two",
          "the name field should follow the profile that became active")
    time.sleep(0.45)
    menu.click(DELETE)
    wait_until(lambda: profile_names(env.stored()) == ["One", "Two"], "Undo did not restore the profile")
    wait_until(lambda: announced(menu) == "Profile restored" and menu.feedback() is None,
               "the restored tab is the confirmation, announced without a loose notice")


@e2e
def deletion_notice_moves_to_the_page_when_popup_closes(env):
    menu = open_profiles(env, ["One", "Two"])
    menu.click("delete-profile")
    wait_deleted(menu)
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
    wait_deleted(menu)
    menu.page.locator(menu.control(DELETE)).focus()
    time.sleep(5)
    check(undo_offered(menu), "Undo should stay long enough to be used")
    wait_until(lambda: menu.hidden(DELETE), "Undo never went away with one profile left", timeout=8)
    check(time.monotonic() - shown_at >= 7.5, "Undo went away too early")
    check(focused(menu, "new-profile"), "focus did not move to the new profile tab")


@e2e
def deletion_notice_expiry_preserves_focus_outside_the_notice(env):
    menu = open_profiles(env, ["One", "Two"])
    menu.click("delete-profile")
    wait_deleted(menu)
    name_input = menu.page.locator(NAME_INPUT)
    name_input.focus()
    wait_until(lambda: menu.hidden(DELETE), "Undo never went away", timeout=10)
    check(name_input.evaluate("input => document.activeElement === input"),
          "the notice stole focus from the profile name")


@e2e
def delete_button_becomes_undo_and_keeps_focus(env):
    menu = open_profiles(env, ["One", "Two", "Three"])
    button = menu.page.locator(menu.control(DELETE))
    place = button.bounding_box()
    button.evaluate("""button => new MutationObserver((changes, observer) => {
      if (button.dataset.undo !== 'true' || button.getAttribute('aria-disabled') === 'true') return;
      observer.disconnect(); button.click(); }).observe(button, { attributes: true })""")
    button.press("Enter")
    wait_until(lambda: profile_names(env.stored()) == ["Two", "Three"], "the active profile was not deleted")
    wait_deleted(menu)
    undo = button.bounding_box()
    check(abs(undo["y"] - place["y"]) < 1 and abs(undo["x"] + undo["width"] - place["x"] - place["width"]) < 12,
          f"Undo should take the place of Delete profile, got {undo} for {place}")
    check(focused(menu, DELETE), "keyboard focus should stay on the button that became Undo")
    time.sleep(0.45)
    check(profile_names(env.stored()) == ["Two", "Three"] and undo_offered(menu),
          "a click right after the button changed should not undo the deletion")
    menu.page.keyboard.press("Enter")
    wait_restored(menu, env)
    check(focused(menu, DELETE), "focus should stay on the button after Undo")


@e2e
def undo_stays_in_the_footer_where_there_is_no_delete_button(env):
    menu = open_profiles(env, ["One", "Two", "Three"])
    menu.click(DELETE)
    wait_deleted(menu)
    menu.click("back")
    menu.wait_view("home")
    check(menu.feedback() == "Profile deleted" and menu.text("feedback-action") == "Undo",
          "the first screen should offer Undo in the footer")
    menu.show("profiles")
    check(undo_offered(menu) and menu.feedback() is None, "the profiles screen should offer Undo on the button")
    menu.click("new-profile")
    check(menu.feedback() == "Profile deleted", "the new profile form should offer Undo in the footer")


@e2e
def undo_ring_starts_full_for_another_deletion_and_expires(env):
    menu = open_profiles(env, ["One", "Two", "Three"])
    drained = lambda: menu.js("""s => parseFloat(getComputedStyle(
      document.querySelector(s + ' .menu-undo-ring-progress')).strokeDashoffset)""", menu.control(DELETE))
    menu.click(DELETE)
    wait_deleted(menu)
    time.sleep(1.5)
    check(12 < drained() < 60, f"the ring should drain while Undo is offered, got {drained()}")
    menu.click(DELETE)
    wait_restored(menu, env)
    menu.page.locator(PROFILE_TABS).nth(2).click()
    wait_until(lambda: env.stored()["activeProfileId"] == "p3", "the third profile was not selected")
    time.sleep(0.45)
    menu.page.locator(menu.control(DELETE)).press("Enter")
    shown_at = time.monotonic()
    wait_deleted(menu)
    check(drained() < 10, f"another deletion should start with a full ring, got {drained()}")
    time.sleep(5)
    check(undo_offered(menu), "Undo should stay long enough to use")
    wait_until(lambda: not undo_offered(menu), "Undo never expired", timeout=8)
    check(time.monotonic() - shown_at >= 7.5, "Undo expired too early")
    check(menu.text(DELETE) == "Delete profile" and announced(menu) == "" and focused(menu, DELETE),
          "the button should delete again, keep the focus and clear the announcement")
    check(profile_names(env.stored()) == ["One", "Two"], "expiring should not restore the profile")


@e2e
def profile_confirmations_are_never_a_loose_notice(env):
    menu = open_profiles(env, ["One", "Two"])
    menu.page.fill(NAME_INPUT, "Main cam")
    menu.page.press(NAME_INPUT, "Enter")
    wait_until(lambda: announced(menu) == "Profile renamed", "the rename was not announced")
    menu.click("new-profile")
    check(menu.feedback() is None, "the rename notice showed up on the new profile form")
    menu.click("cancel-profile")
    menu.click("back")
    menu.wait_view("home")
    check(menu.feedback() is None, "the rename notice showed up on the first screen")
    previous_announcement = announced(menu)
    menu.page.locator("#popup-menu [data-menu=\"home-profile-switcher\"] label").nth(1).click()
    wait_until(lambda: env.stored()["activeProfileId"] == "p2", "the selected profile was not saved")
    wait_until(lambda: menu.js(f"document.querySelector('{HOME_PROFILE}:checked')?.value") == "p2",
               "profile p2 should be checked")
    menu.page.wait_for_selector('#popup-menu[aria-busy="false"]')
    check(announced(menu) == previous_announcement,
          "the selected tab should confirm the profile without a new announcement")
    menu.show("display")
    check(menu.feedback() is None, "the selection notice showed up on the display screen")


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
    wait_until(lambda: env.toast() == "Two", "the shortcut notice did not appear")
    check(env.pg.locator('[data-stream-crop-page-toast]').aria_snapshot() == "- status: Profile Two selected",
          "the shortcut notice should announce the profile selection without repeating the visible name")


@e2e
@with_language("pt-BR")
def shortcut_announces_profile_selection_in_portuguese(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["Principal"])})
    env.open_twitch()
    env.open_crop()
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 1})
    wait_until(lambda: env.toast() == "Principal", "the shortcut notice did not appear")
    check(env.pg.locator('[data-stream-crop-page-toast]').aria_snapshot() == "- status: Perfil Principal selecionado",
          "the shortcut notice should announce the profile selection in Portuguese")


@e2e
def page_notice_update_clears_the_profile_announcement(env):
    env.open_twitch()
    env.in_content_script("""() => {
      const t = StreamCropCore.createTranslator('en');
      const { setButtonContent } = StreamCropUI.create({ t });
      const { showPageToast } = StreamCropPageToast.create({ t, resolvedUILanguage: 'en', setButtonContent });
      globalThis.profileNotice = showPageToast('Principal', {
        duration: 0, announcement: 'Profile Principal selected'
      });
    }""")
    notice = env.pg.locator('[data-stream-crop-page-toast]')
    check(notice.aria_snapshot() == "- status: Profile Principal selected",
          "the notice should initially announce the profile selection")
    env.in_content_script("() => globalThis.profileNotice.update('Loading video…')")
    check(env.toast() == "Loading video…", "the updated message should stay visible")
    check(notice.aria_snapshot() == "- status: Loading video…",
          "updating the notice should remove the old announcement and expose the new message")
    check(notice.locator('.sc-visually-hidden').text_content() == "",
          "updating the notice should clear the screen reader text")
    env.in_content_script("() => { globalThis.profileNotice.remove(); delete globalThis.profileNotice; }")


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
    wait_until(lambda: env.toast() == "No profile on shortcut 3", "no explanation for shortcut 3")
    check(env.stored()["activeProfileId"] == "p1", "the active profile should not change")


@e2e
def shortcut_on_channel_without_profiles_explains_why(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch("/canalb")
    menu = env.open_menu(expect="empty")
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 1})
    wait_until(lambda: env.toast() == "No profile on shortcut 1",
               "no explanation for a shortcut on a channel without profiles")
    check(menu.view() == "empty", "the popup should keep asking for a frame")


@e2e
def profiles_screen_shows_the_shortcut_and_opens_its_settings(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    page = env.open_twitch("/directory")
    page.evaluate("window.__goto('/canala', false)")
    menu = env.open_menu()
    menu.show("profiles")
    label = wait_until(lambda: (text := menu.text("profile-shortcut")) and "checking" not in text and text,
                       "the profiles screen did not load the shortcut")
    check(label.startswith("Shortcut 1: "), f"unexpected shortcut label {label!r}")
    link = menu.page.locator(menu.control("configure-shortcut"))
    assigned = "not assigned" not in label
    check(link.inner_text() == ("Change" if assigned else "Set up"), f"unexpected link {link.inner_text()!r}")
    check(link.get_attribute("aria-label").startswith("Change shortcut 1 (" if assigned else "Set up shortcut 1 "),
          f"unexpected link name {link.get_attribute('aria-label')!r}")
    check(menu.js("s => document.querySelector(s).tagName", menu.control("profile-shortcut")) == "P",
          "the shortcut should be a line of text, not a button")
    menu.js("""() => { window.__createdTabs = []; const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = (options) => { window.__createdTabs.push(options.url); return create(options); }; }""")
    tabs = env.sw.evaluate("chrome.tabs.query({}).then(tabs => tabs.length)")
    menu.click("configure-shortcut")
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
        check(following(menu, "profile-name") == "save-profile" and menu.js(
            "s => document.querySelector(s).parentElement.nextElementSibling.dataset.menu",
            menu.control("profile-name")) == "profile-message", "the name error should sit right below the field")
    menu.page.fill(NAME_INPUT, "  Main   cam ")
    menu.click("save-profile")
    wait_until(lambda: profile_names(env.stored()) == ["Main cam", "Two"], "the new name was not saved")
    wait_until(lambda: announced(menu) == "Profile renamed", "the rename was not announced")
    check(menu.feedback() is None, "the new name on the tab is the confirmation, without a loose notice")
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
    wait_deleted(menu)
    check(focused(menu, DELETE), "focus should stay on the button that became Undo with one profile left")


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
    wait_deleted(menu)
    menu.click("back")
    menu.wait_view("home")
    wait_until(lambda: menu.feedback() == "Profile deleted", "the first screen did not offer Undo in the footer")
    undo_state = menu.js(action_state)
    check(undo_state == {"iconOnly": False, "labelHidden": False, "labelText": "Undo", "title": None},
          f"Undo button should show its label next to the icon, got {undo_state}")
    env.in_content_script("""() => {
      chrome.storage.local.set = () => Promise.reject(new Error("storage failed"));
    }""")
    menu.show("profiles")
    menu.click("auto-start")
    wait_until(lambda: menu.feedback() == "Could not save the automatic start setting.",
               "the error notice did not appear")
    dismiss_state = menu.js(action_state)
    check(dismiss_state == {"iconOnly": True, "labelHidden": True, "labelText": "Dismiss", "title": "Dismiss"},
          f"Dismiss button should stay icon-only, got {dismiss_state}")


@e2e
def save_appears_only_while_the_profile_name_differs(env):
    menu = open_profiles(env, ["One", "Two"])
    check(menu.hidden("save-profile"), "Save should be hidden while the name has not changed")
    menu.page.fill(NAME_INPUT, "  One  ")
    check(menu.hidden("save-profile"), "Save should stay hidden for the same normalized name")
    menu.page.fill(NAME_INPUT, "Main cam")
    check(not menu.hidden("save-profile"), "Save should appear once the profile name changes")
    box = menu.js("""() => { const r = s => document.querySelector(`#popup-menu [data-menu="${s}"]`)
      .getBoundingClientRect(); const [field, save] = [r('profile-name'), r('save-profile')];
      return save.left >= field.left && save.right <= field.right && save.top >= field.top
        && save.bottom <= field.bottom; }""")
    check(box, "Save should sit inside the name field, without moving the rest of the screen")
    menu.page.fill(NAME_INPUT, "One")
    check(menu.hidden("save-profile"), "Save should hide again when reverted to the current name")
    menu.page.press(NAME_INPUT, "Enter")
    check(profile_names(env.stored()) == ["One", "Two"] and menu.text("profile-message") == "",
          "Enter with the same name should do nothing")
    menu.page.fill(NAME_INPUT, "Main cam")
    menu.click("save-profile")
    wait_until(lambda: profile_names(env.stored()) == ["Main cam", "Two"], "the renamed profile was not saved")
    wait_until(lambda: menu.hidden("save-profile"), "Save should hide again after saving the new name")
    menu.page.fill(NAME_INPUT, "Main view")
    menu.page.focus(menu.control("save-profile"))
    menu.page.keyboard.press("Enter")
    wait_until(lambda: profile_names(env.stored()) == ["Main view", "Two"], "the keyboard rename was not saved")
    wait_until(lambda: menu.hidden("save-profile"), "Save should hide after the keyboard rename")
    check(menu.js(f"document.activeElement === document.querySelector('{NAME_INPUT}')"),
          "keyboard focus should return to the name field when Save hides")
    menu.page.fill(NAME_INPUT, "Typed")
    menu.page.press(NAME_INPUT, "Enter")
    wait_until(lambda: profile_names(env.stored()) == ["Typed", "Two"], "Enter in the field did not save")
    menu.click("new-profile")
    check(not menu.hidden("save-profile") and menu.page.locator(menu.control("save-profile"))
          .get_attribute("aria-label") == "Create", "Create should show while creating a new profile")


@e2e
def new_profile_is_a_tab_until_the_limit(env):
    menu = open_profiles(env, ["One", "Two", "Three"])
    popup_height = "document.querySelector('.popup').getBoundingClientRect().height"
    check(menu.hidden("new-profile"), "the + tab should hide at the profile limit")
    check(menu.js("document.querySelector('#popup-context').textContent") == "3 of 3", "unexpected count")
    height = menu.js(popup_height)
    menu.click("delete-profile")
    wait_deleted(menu)
    add = menu.page.locator(menu.control("new-profile"))
    check(add.is_visible() and add.get_attribute("aria-label") == "New profile",
          "the + tab should come back below the limit, named New profile")
    check(menu.js("s => document.querySelector(s).parentElement.dataset.menu", menu.control("new-profile"))
          == "profiles-profile-switcher" and following(menu, "new-profile") is None,
          "New profile should be the last segment of the profile tabs")
    check(menu.js("document.querySelectorAll('#popup-menu [data-menu=\"new-profile\"]').length") == 1,
          "only the profiles screen has the + tab")
    check(menu.js(popup_height) == height, "leaving the limit should not change the height of the screen")
    add.focus()
    menu.page.keyboard.press("Enter")
    check(not menu.hidden("cancel-profile") and menu.hidden("profiles-profile-switcher"),
          "the + tab should start a new profile")
    check(menu.js(f"document.activeElement === document.querySelector('{NAME_INPUT}')")
          and menu.page.locator(NAME_INPUT).input_value() == "", "the empty name field should take focus")
    menu.page.keyboard.press("Escape")
    check(add.evaluate("button => document.activeElement === button"), "Escape should return focus to the + tab")


@e2e
def long_profile_names_are_limited_shown_in_full_on_hover_and_never_cut(env):
    old_name = "A name saved before the limit"
    menu = open_profiles(env, [old_name, "Twenty characters ok", "Short"])
    name_input = menu.page.locator(NAME_INPUT)
    check(name_input.get_attribute("maxlength") == "20", "the name field should take 20 characters")
    check(name_input.input_value() == old_name and profile_names(env.stored())[0] == old_name,
          "an older, longer name should stay whole")
    tab = menu.page.locator(PROFILE_TABS).first
    tab.hover()
    check(tab.get_attribute("title") == old_name, "a cut tab should show the whole name on hover")
    short = menu.page.locator(PROFILE_TABS).nth(2)
    short.hover()
    check(short.get_attribute("title") is None, "a tab that fits should not repeat its name in a tooltip")
    overflow = menu.js("""() => { const popup = document.querySelector('.popup');
      return popup.scrollWidth > popup.clientWidth; }""")
    check(not overflow, "long names should not widen the popup")
    menu.page.close()
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 2})
    wait_until(lambda: env.toast() == "Twenty characters ok", "a 20 character name should fit")
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 1})
    wait_until(lambda: env.toast() == "A name saved before…",
               "the notice over the video should shorten an older, longer name")
    check(env.pg.locator('[data-stream-crop-page-toast]').aria_snapshot() == f"- status: Profile {old_name} selected",
          "the profile selection announcement should keep the full name")


@e2e
def page_notice_sits_inside_the_enlarged_view_and_follows_it(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.open_crop()
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 3})
    wait_until(lambda: env.toast() == "No profile on shortcut 3", "the notice did not appear")
    before = env.js(TOAST_PLACE)
    check(before["parent"] == "__stream_crop_root" and before["fits"],
          f"the notice should sit at the top of the enlarged view, centered, got {before}")
    env.js("document.getElementById('player').style.width = '560px'")
    after = wait_until(lambda: (place := env.js(TOAST_PLACE))["width"] < before["width"] and place,
                       "the enlarged view did not follow the player")
    check(after["fits"], f"the notice should follow the enlarged view when it changes size, got {after}")
    env.seed({"__stream_crop_profile:canala": profile_store(["Other"])})
    wait_until(lambda: env.toast() == "Profiles changed, reopen Reframe",
               "the notice about the changed profiles did not appear")
    wait_until(lambda: not env.exists(ROOT), "Reframe did not close")
    place = env.js(TOAST_PLACE)
    check(place["parent"] == "HTML" and place["fits"],
          f"the notice should stay on the page when the enlarged view closes, got {place}")


@e2e
def page_notice_keeps_its_place_without_the_enlarged_view(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 3})
    wait_until(lambda: env.toast() == "No profile on shortcut 3", "the notice did not appear")
    place = env.js(TOAST_PLACE)
    check(place["parent"] == "HTML" and place["fits"],
          f"without the enlarged view, the notice should sit at the top of the window, got {place}")
    env.open_frame_editor()
    env.command({"type": "activate-profile-shortcut", "shortcutSlot": 1})
    wait_until(lambda: env.toast() == "Finish before switching",
               "the notice did not appear over the frame editor")
    place = env.js(TOAST_PLACE)
    check(place["parent"] == "HTML" and place["fits"],
          f"with the frame editor open, the notice should not move into it, got {place}")
