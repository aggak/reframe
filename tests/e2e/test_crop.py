import time

from harness import CROP, EDITOR, ROOT, check, e2e, profile_store, wait_until

SAVE_IN_EDITOR = f"{EDITOR} [data-stream-crop-button=\"primary\"]"


def drag(env, start, end):
    box = env.js("(() => { const r = document.querySelector('[data-stream-crop-selection-preview]')"
                 ".getBoundingClientRect(); return {x: r.x, y: r.y, width: r.width, height: r.height}; })()")
    point = lambda fx, fy: (box["x"] + box["width"] * fx, box["y"] + box["height"] * fy)
    env.pg.mouse.move(*point(*start))
    env.pg.mouse.down()
    env.pg.mouse.move(*point(*end), steps=12)
    env.pg.mouse.up()


@e2e
def opens_saved_profile_and_closes(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    check(env.stream_visible() == "false", "the enlarged view should replace the stream")
    links = menu.js("[...document.querySelectorAll('#popup-menu [data-menu-link]')].map(b => b.dataset.menu)")
    check(links == ["profiles-link", "display-link"], f"unexpected menu sections {links}")
    check(menu.js("document.querySelector('#popup-context').textContent") == "canala",
          "the popup should name the channel")
    menu.click("close-view")
    wait_until(lambda: not env.exists(ROOT), "Reframe did not close")
    menu.wait_closed()


@e2e
def popup_asks_for_a_frame_without_profile(env):
    env.open_twitch()
    menu = env.open_menu(expect="empty")
    check(not env.exists(ROOT), "nothing should cover the video before a frame is chosen")
    check(menu.hidden("back"), "the first screen should not offer a way back")
    focused = menu.js("document.activeElement?.dataset.menu ?? null")
    check(focused == "select-frame", f"focus should be on Select frame, got {focused}")
    menu.page.close()
    wait_until(lambda: env.menu_state() == {"view": "closed"}, "closing the popup left the page waiting")


@e2e
def opening_saved_profile_does_not_write_storage(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.sw.evaluate("""() => { self.__writes = 0; chrome.storage.onChanged.addListener((changes) => {
      if (changes['__stream_crop_profile:canala']) self.__writes++; }); }""")
    env.open_crop()
    env.close_crop()
    time.sleep(0.5)
    writes = env.sw.evaluate("self.__writes")
    check(writes == 0, f"opening and closing wrote the profile {writes} times")


@e2e
def draws_crop_and_saves_first_profile(env):
    env.open_twitch()
    menu = env.open_menu(expect="empty")
    menu.click("select-frame")
    menu.wait_closed("the popup stayed open over the frame editor")
    env.pg.wait_for_selector(EDITOR)
    drag(env, (0.25, 0.25), (0.75, 0.75))
    wait_until(lambda: env.js(f"document.querySelector('{SAVE_IN_EDITOR}')?.disabled === false"),
               "Save stayed disabled after drawing a crop")
    env.click(SAVE_IN_EDITOR)
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    store = wait_until(env.stored, "the profile was not saved")
    crop = store["profiles"][0]["crop"]
    for key, expected in {"x": 0.25, "y": 0.25, "width": 0.5, "height": 0.5}.items():
        check(abs(crop[key] - expected) < 0.03, f"saved crop {crop} does not match the drawn area")
    check(store["profiles"][0]["shortcutSlot"] == 1, "the first profile should use shortcut 1")


@e2e
def editor_keeps_focus_on_save_when_window_resizes(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_frame_editor()
    wait_until(lambda: env.js(f"document.querySelector('{SAVE_IN_EDITOR}')?.disabled === false"),
               "Save is not ready in the editor")
    env.js(f"document.querySelector('{SAVE_IN_EDITOR}').focus()")
    env.pg.set_viewport_size({"width": 1300, "height": 760})
    env.js("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
    time.sleep(0.5)
    focused = env.active_element()
    check("streamCropButton" in focused["data"] and focused["label"].startswith("Save"),
          f"focus left Save after resizing: {focused}")


@e2e
def editor_shows_reconnect_notice_when_video_disappears(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_frame_editor()
    env.js("document.getElementById('v').remove(); document.body.appendChild(document.createElement('i'))")
    wait_until(lambda: env.js(f"!document.querySelector('{EDITOR} [data-stream-crop-suspended]').hidden"),
               "the reconnect notice did not appear")


@e2e
def watch_stream_pauses_drawing_and_escape_returns(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.pg.get_by_role("button", name="Watch the full stream", exact=True).click()
    wait_until(lambda: env.stream_visible() == "true", "the full stream did not appear")
    check(env.return_hint() == "Press Esc to return to the crop", "clicking the crop did not show the Escape hint")
    env.assert_frozen()
    env.js("document.body.focus()")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.stream_visible() == "false", "Escape did not return to the enlarged view")
    env.wait_drawing()
    check(env.js("window.__escapes") == 0, "the Escape that returned to the crop should not reach the page")
    check(env.return_hint() is None, "the Escape hint stayed after returning to the crop")


@e2e
def cropped_player_keeps_keyboard_controls_without_the_menu_or_guide(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    watch = env.pg.get_by_role("button", name="Watch the full stream", exact=True)
    watch.hover()
    overlays = "[data-stream-crop-menu-toggle], [data-stream-crop-view-corner], [data-stream-crop-view-hint]"
    check(env.pg.locator(overlays).count() == 0, "the old menu or guide is still mounted over the player")
    watch.press("Enter")
    wait_until(lambda: env.stream_visible() == "true", "Enter did not reveal the full stream")
    check(env.js(f"document.activeElement === document.querySelector('{ROOT}')"),
          "revealing the full stream moved keyboard focus away from Reframe")
    return_overlay = "[data-stream-crop-return-guide], [data-stream-crop-return-button]"
    check(env.pg.locator(return_overlay).count() == 0, "the old return button is still mounted")
    hint = env.pg.get_by_text("Press Esc to return to the crop", exact=True)
    hint.wait_for(state="visible", timeout=1000)
    hint.wait_for(state="hidden", timeout=4500)
    check(env.stream_visible() == "true", "the full stream closed when the hint disappeared")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.stream_visible() == "false", "Escape did not restore the crop")
    check(env.js("document.activeElement.matches('[data-stream-crop-watch-stream]')"),
          "returning to the crop did not restore keyboard focus to the watch button")
    env.wait_drawing()


@e2e
def thumbnail_keeps_drawing(env):
    store = profile_store(["One"])
    store["profiles"][0]["thumbnail"] = {"enabled": True, "crop": None, "corner": "bottom-right", "size": "medium"}
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    env.wait_drawing(f"{ROOT} button:not([hidden]) canvas", "the thumbnail is not drawing")


@e2e
def thumbnail_follows_resize_while_video_is_paused(env):
    store = profile_store(["One"])
    store["profiles"][0]["viewMode"] = "fullscreen"
    store["profiles"][0]["thumbnail"] = {"enabled": True, "crop": None, "corner": "bottom-right", "size": "medium"}
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    env.js("document.getElementById('v').pause()")
    position = (f"(() => {{ const r = document.querySelector('{ROOT} button:not([hidden]) canvas')"
                ".parentElement.getBoundingClientRect(); return [r.right, r.bottom, r.width]; })()")
    env.pg.set_viewport_size({"width": 1340, "height": 760})
    time.sleep(0.03)
    env.pg.set_viewport_size({"width": 1180, "height": 700})
    time.sleep(0.5)
    settled = env.js(position)
    check(abs(settled[0] - (1180 - 12)) < 1.5 and abs(settled[1] - (700 - 12)) < 1.5,
          f"the thumbnail did not follow the window to the bottom right corner: {settled}")
    env.js("window.dispatchEvent(new Event('resize'))")
    time.sleep(0.3)
    check(env.js(position) == settled, f"the thumbnail position was stale after resizing: {settled}")


@e2e
def full_window_choice_is_saved_when_closing_right_away(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    menu.js("() => { sendCommand('set-view-mode', { viewMode: 'fullscreen' }); sendCommand('close'); }")
    wait_until(lambda: not env.exists(ROOT), "Reframe did not close")
    wait_until(lambda: env.stored()["profiles"][0]["viewMode"] == "fullscreen",
               "Use the entire window was not saved")


@e2e
def full_window_choice_follows_the_popup(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    menu.show("display")
    in_player = f"document.querySelector('{ROOT}').parentElement.id === 'player'"
    check(env.js(in_player), "the enlarged view should start inside the player")
    menu.click("expand-window")
    wait_until(lambda: env.stored()["profiles"][0]["viewMode"] == "fullscreen",
               "Use the entire window was not saved")
    check(not env.js(in_player), "the enlarged view did not leave the player")
    menu.click("expand-window")
    wait_until(lambda: env.stored()["profiles"][0]["viewMode"] == "player",
               "going back to the player was not saved")
    check(env.js(in_player), "the enlarged view did not return to the player")


@e2e
def ad_shows_full_stream_and_returns_after(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.js("window.__showAd()")
    wait_until(lambda: env.stream_visible() == "true", "the ad did not show the full stream")
    check(env.return_hint() is None, "the Escape hint should not appear for an ad")
    env.js("window.__hideAd()")
    wait_until(lambda: env.stream_visible() == "false", "the enlarged view did not return after the ad")
    env.wait_drawing()


@e2e
def ad_with_new_video_returns_to_crop(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.js("window.__showAd()")
    wait_until(lambda: env.stream_visible() == "true", "the ad did not show the full stream")
    env.js("() => { window.__hideAd(); window.__goto('/canala', true); }")
    wait_until(lambda: env.stream_visible() == "false",
               "the enlarged view did not return after the ad swapped the video", timeout=8)
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "there should be one Reframe overlay")
    env.wait_drawing()


@e2e
def escape_during_ad_passes_to_the_page(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.js("window.__showAd()")
    wait_until(lambda: env.stream_visible() == "true", "the ad did not show the full stream")
    env.js("document.body.focus()")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.js("window.__escapes") == 1, "Escape did not reach the page during the ad")
    check(env.stream_visible() == "true", "Escape should not hide the ad")


@e2e
def escape_returns_to_crop_when_ad_starts_on_full_stream(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.click("[data-stream-crop-watch-stream]")
    wait_until(lambda: env.stream_visible() == "true", "the full stream did not appear")
    env.js("window.__showAd()")
    time.sleep(0.5)
    env.js("document.body.focus()")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.stream_visible() == "false", "Escape did not return to the enlarged view")


@e2e
def thumbnail_double_click_stays_out_of_player(env):
    store = profile_store(["One"])
    store["profiles"][0]["thumbnail"] = {"enabled": True}
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    env.js("""window.playerClicks = [];
      for (const type of ['click', 'dblclick']) {
        document.querySelector('#player').addEventListener(type, event => playerClicks.push(event.type));
      }""")
    env.pg.locator("[data-stream-crop-thumbnail]").dblclick()
    check(env.stream_visible() == "true", "the thumbnail did not reveal the stream")
    check(env.js("playerClicks") == [], "a thumbnail click reached the player")


@e2e
def shortcut_wait_ends_when_leaving_channel(env):
    env.open_twitch()
    env.js("document.querySelector('#v').remove()")
    env.send({"type": "activate-profile-shortcut", "shortcutSlot": 1})
    wait_until(lambda: env.toast() == "Waiting for the Twitch video to load…", "missing waiting notice")
    env.js("window.__goto('/directory', false)")
    wait_until(lambda: env.toast() is None, "the abandoned shortcut left a notice in the directory")


@e2e
def escape_reaches_chat_and_page_menus(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.click("[data-stream-crop-watch-stream]")
    for control in ["<input>", "<textarea></textarea>", "<div contenteditable></div>",
                    '<div role="menu"><button></button></div>', '<div role="dialog"><button></button></div>',
                    '<div role="listbox"><button></button></div>']:
        env.pg.evaluate("""html => {
          const chat = document.querySelector('#chat');
          chat.innerHTML = html;
          const field = chat.querySelector('button') || chat.firstElementChild;
          field.focus();
        }""", control)
        before = env.js("window.__escapes")
        env.pg.keyboard.press("Escape")
        check(env.js("window.__escapes") == before + 1 and env.stream_visible() == "true",
              f"Escape did not reach {control} in the full stream")

    env.js("document.querySelector('#volume').style.display = ''")
    env.pg.locator("#volume").focus()
    env.pg.keyboard.press("Escape")
    check(env.stream_visible() == "false", "Escape on the volume slider did not restore the crop")


@e2e
def same_video_restores_keyboard_focus(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    watch = env.pg.locator("[data-stream-crop-watch-stream]")
    watch.focus()
    env.js("window.savedVideo = document.querySelector('#v'); savedVideo.remove()")
    env.pg.locator(f'{ROOT}[data-stream-crop-suspended-state="true"]').wait_for(state="attached")
    env.js("document.querySelector('#player').prepend(savedVideo)")
    watch.wait_for()
    check(watch.evaluate("button => button === document.activeElement"), "the returning video lost focus")


@e2e
def reconnect_restores_keyboard_focus(env):
    store = profile_store(["One"])
    store["profiles"][0]["thumbnail"] = {"enabled": True}
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    env.js("document.querySelector('#chat').appendChild(document.createElement('textarea'))")
    watch = "[data-stream-crop-watch-stream]"
    for selector in [watch, "[data-stream-crop-thumbnail]", "#chat textarea", ROOT]:
        if selector == ROOT:
            env.click(watch)
        env.pg.locator(selector).focus()
        env.js(f"window.previousCrop = document.querySelector('{ROOT}'); window.__goto('/canala', true)")
        wait_until(lambda: env.js(f"!previousCrop.isConnected && !!document.querySelector('{ROOT}')"),
                   "the crop was not recreated")
        check(env.js(f"document.activeElement.matches('{selector}')"), f"reconnection lost focus on {selector}")


@e2e
def escape_collapses_full_window_and_saves(env):
    store = profile_store(["One"])
    store["profiles"][0]["viewMode"] = "fullscreen"
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    env.js("document.querySelector('#chat').appendChild(document.createElement('textarea')).focus()")
    env.pg.keyboard.press("Escape")
    check(env.js("window.__escapes") == 1 and env.menu_state()["viewMode"] == "fullscreen",
          "Escape in chat collapsed the enlarged view")
    env.js("""const dialog = document.createElement('dialog');
        dialog.innerHTML = '<button>Close</button>';
        document.body.append(dialog);
        dialog.showModal();""")
    env.pg.keyboard.press("Escape")
    env.pg.locator("dialog[open]").wait_for(state="hidden", timeout=5000)
    check(env.menu_state()["viewMode"] == "fullscreen", "closing the dialog collapsed the crop")
    env.pg.locator("[data-stream-crop-watch-stream]").focus()
    env.pg.keyboard.press("Escape")
    check(env.js(f"document.querySelector('{ROOT}').parentElement.id === 'player'"), "crop stayed expanded")
    check(env.js("window.__escapes") == 2, "Escape also reached the page")
    wait_until(lambda: env.stored()["profiles"][0]["viewMode"] == "player", "player choice was not saved")


@e2e
def cancelling_frame_editor_restores_full_stream(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.click("[data-stream-crop-watch-stream]")
    env.in_content_script("() => StreamCropSession.getCurrentMode().runMenuCommand({command: 'edit-frame'})")
    env.pg.wait_for_selector(EDITOR)
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.stream_visible() == "true", "cancel did not restore the manual full stream")
    env.pg.keyboard.press("Escape")
    check(env.stream_visible() == "false", "restored full stream did not respond to Escape")


@e2e
def profile_shortcut_waits_for_end_of_ad(env):
    store = profile_store(["One", "Two"])
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    for slot in [2, 1]:
        if slot == 1:
            env.click("[data-stream-crop-watch-stream]")
        env.js("window.__showAd()")
        wait_until(lambda: env.stream_visible() == "true", "the full stream did not appear")
        env.send({"type": "activate-profile-shortcut", "shortcutSlot": slot})
        profile = store["profiles"][slot - 1]
        wait_until(lambda: env.toast() == f"Profile {profile['name']} selected", "shortcut was not applied")
        check(env.stream_visible() == "true", "the shortcut covered the ad")
        env.js("window.__hideAd()")
        wait_until(lambda: env.stream_visible() == "false", "the crop did not return after the ad")
        check(env.stored()["activeProfileId"] == profile["id"], "the selected profile was lost")


@e2e
def shortcut_shows_ad_before_applying_profile(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.open_crop()
    visible = env.in_content_script("""() => {
        const marker = document.createElement('div');
        marker.dataset.aTarget = 'video-ad-label';
        document.querySelector('#player').append(marker);
        void StreamCropSession.getCurrentMode().activateProfileShortcut(2);
        return document.querySelector('#__stream_crop_root').dataset.streamCropStreamVisible;
    }""")
    check(visible == "true", "the shortcut applied the profile before showing the ad")


@e2e
def shortcut_restores_crop_after_video_changes_during_save(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    env.open_crop()
    env.click("[data-stream-crop-watch-stream]")
    env.js("window.__showAd()")
    env.in_content_script("""() => {
        const pending = new Promise(resolve => { globalThis.releaseWrite = resolve; });
        void StreamCropProfileStorage.enqueueProfileWrite('__stream_crop_profile:canala', () => pending);
        void StreamCropSession.getCurrentMode().activateProfileShortcut(2);
    }""")
    env.js(f"window.oldRoot = document.querySelector('{ROOT}'); window.__goto('/canala', true)")
    wait_until(lambda: env.js(f"!oldRoot.isConnected && !!document.querySelector('{ROOT}')"),
               "the replacement video did not reconnect")
    env.in_content_script("() => releaseWrite()")
    wait_until(lambda: env.stored()["activeProfileId"] == "p2", "the shortcut selection was lost")
    check(env.stream_visible() == "true", "the crop covered the ad after reconnection")
    env.js("window.__hideAd()")
    wait_until(lambda: env.stream_visible() == "false", "the crop did not return on the replacement video")
