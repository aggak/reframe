import time

from harness import ROOT, check, e2e, profile_store, wait_until

STREAM_VISIBLE = f"document.querySelector('{ROOT}').dataset.streamCropStreamVisible"
EDITOR = f"{ROOT}[data-stream-crop-frame-editor]"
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
    env.open_crop()
    check(env.stream_visible() == "false", "the enlarged view should replace the stream")
    check(env.menu_open(), "opening from the toolbar should show the menu")
    tabs = env.js("[...document.querySelectorAll('[data-stream-crop-menu-part=\"navigation\"] button')]"
                  ".map(b => b.dataset.streamCropMenuAction)")
    check(tabs == ["profiles", "display"], f"unexpected menu tabs {tabs}")
    env.close_menu()
    env.click(f"{ROOT} [data-stream-crop-close]")
    wait_until(lambda: not env.exists(ROOT), "Reframe did not close")


@e2e
def opens_menu_to_choose_crop_without_profile(env):
    env.open_twitch()
    env.open_crop(expect="empty")
    wait_until(env.menu_open, "the menu should open when there is no profile")
    check(not env.exists(f"{ROOT} [data-stream-crop-menu-part=\"navigation\"]"),
          "empty controls should not show section navigation")
    focused = env.active_element()
    check("streamCropSelectFrame" in focused["data"], f"focus should be on the crop button, got {focused}")
    env.click(f"{ROOT} [data-stream-crop-close]")
    wait_until(lambda: not env.exists(ROOT), "Reframe did not close")


@e2e
def opening_saved_profile_does_not_write_storage(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.sw.evaluate("""() => { self.__writes = 0; chrome.storage.onChanged.addListener((changes) => {
      if (changes['__stream_crop_profile:canala']) self.__writes++; }); }""")
    env.open_crop()
    env.close_menu()
    env.click(f"{ROOT} [data-stream-crop-close]")
    wait_until(lambda: not env.exists(ROOT), "Reframe did not close")
    time.sleep(0.5)
    writes = env.sw.evaluate("self.__writes")
    check(writes == 0, f"opening and closing wrote the profile {writes} times")


@e2e
def draws_crop_and_saves_first_profile(env):
    env.open_twitch()
    env.open_crop(expect="empty")
    env.click(f"{ROOT} [data-stream-crop-select-frame]")
    env.pg.wait_for_selector(EDITOR)
    drag(env, (0.25, 0.25), (0.75, 0.75))
    wait_until(lambda: env.js(f"document.querySelector('{SAVE_IN_EDITOR}')?.disabled === false"),
               "Save stayed disabled after drawing a crop")
    env.click(SAVE_IN_EDITOR)
    env.pg.wait_for_selector(f"{ROOT} [data-stream-crop-layout-toggle]", state="attached")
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
    env.open_crop()
    env.click(f"{ROOT} [data-stream-crop-layout-toggle]")
    env.pg.wait_for_selector(EDITOR)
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
    env.open_crop()
    env.click(f"{ROOT} [data-stream-crop-layout-toggle]")
    env.pg.wait_for_selector(EDITOR)
    env.js("document.getElementById('v').remove(); document.body.appendChild(document.createElement('i'))")
    wait_until(lambda: env.js(f"!document.querySelector('{EDITOR} [data-stream-crop-suspended]').hidden"),
               "the reconnect notice did not appear")


@e2e
def watch_stream_pauses_drawing_and_escape_returns(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.close_menu()
    env.click("[data-stream-crop-watch-stream]")
    wait_until(lambda: env.stream_visible() == "true", "the full stream did not appear")
    env.assert_frozen()
    env.js("document.body.focus()")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.stream_visible() == "false", "Escape did not return to the enlarged view")
    env.wait_drawing()
    check(env.js("window.__escapes") == 0, "the Escape that returned to the crop should not reach the page")


@e2e
def thumbnail_keeps_drawing(env):
    store = profile_store(["One"])
    store["profiles"][0]["thumbnail"] = {"enabled": True, "crop": None, "corner": "bottom-right", "size": "medium"}
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    env.close_menu()
    env.wait_drawing(f"{ROOT} button:not([hidden]) canvas", "the thumbnail is not drawing")


@e2e
def thumbnail_follows_resize_while_video_is_paused(env):
    store = profile_store(["One"])
    store["profiles"][0]["viewMode"] = "fullscreen"
    store["profiles"][0]["thumbnail"] = {"enabled": True, "crop": None, "corner": "bottom-right", "size": "medium"}
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    env.close_menu()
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
    env.open_crop()
    env.js("""() => { document.querySelector('[data-stream-crop-expand-window]').click();
      document.querySelector('[data-stream-crop-close]').click(); }""")
    wait_until(lambda: env.stored()["profiles"][0]["viewMode"] == "fullscreen",
               "Use the entire window was not saved")


@e2e
def ad_shows_full_stream_and_returns_after(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.close_menu()
    env.js("window.__showAd()")
    wait_until(lambda: env.stream_visible() == "true", "the ad did not show the full stream")
    env.js("window.__hideAd()")
    wait_until(lambda: env.stream_visible() == "false", "the enlarged view did not return after the ad")
    env.wait_drawing()


@e2e
def ad_with_new_video_returns_to_crop(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.close_menu()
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
    env.close_menu()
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
    env.close_menu()
    env.click("[data-stream-crop-watch-stream]")
    wait_until(lambda: env.stream_visible() == "true", "the full stream did not appear")
    env.js("window.__showAd()")
    time.sleep(0.5)
    env.js("document.body.focus()")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.stream_visible() == "false", "Escape did not return to the enlarged view")
