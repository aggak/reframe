import time

from harness import CROP, EDITOR, ROOT, check, e2e, profile_store, wait_until
from test_crop import drag

IMAGE = f"{ROOT} > [data-stream-crop-thumbnail]"
SAVE_IN_EDITOR = f"{EDITOR} [data-stream-crop-button=\"primary\"]"


def stored_thumbnail(env):
    return env.stored()["profiles"][0].get("thumbnail") or {}


def open_display(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    menu.show("display")
    return menu


def visible(env, selector):
    return env.js(f"(() => {{ const e = document.querySelector('{selector}'); return !!e && !e.hidden; }})()")


def enable(env, menu):
    menu.click("thumbnail-toggle")
    wait_until(lambda: stored_thumbnail(env).get("enabled") is True, "the thumbnail was not turned on")


@e2e
def thumbnail_toggle_shows_and_hides_it_keeping_settings(env):
    menu = open_display(env)
    details = ["crop-thumbnail", "reset-thumbnail-crop", "move-thumbnail", "resize-thumbnail"]
    extras = "[...document.querySelectorAll('.menu-thumbnail > :not(.menu-check)')].every(e => e.hidden)"
    check(not visible(env, IMAGE), "thumbnail should start hidden")
    check(all(menu.hidden(hook) for hook in details), "a thumbnail that is off should not show its tools")
    check(menu.js(extras), "a thumbnail that is off should show only its name and checkbox")
    enable(env, menu)
    wait_until(lambda: not any(menu.hidden(hook) for hook in details), "the tools did not come back with the thumbnail")
    check(menu.page.locator(".menu-thumbnail-summary").is_visible(), "the summary did not come back with the thumbnail")
    wait_until(lambda: visible(env, IMAGE), "thumbnail did not appear")
    menu.click("resize-thumbnail")
    wait_until(lambda: stored_thumbnail(env).get("size") == "medium", "the size change was not saved")
    menu.click("thumbnail-toggle")
    wait_until(lambda: stored_thumbnail(env).get("enabled") is False, "thumbnail was not turned off")
    wait_until(lambda: not visible(env, IMAGE), "thumbnail stayed visible")
    wait_until(lambda: all(menu.hidden(hook) for hook in details), "the tools stayed after turning the thumbnail off")
    check(stored_thumbnail(env).get("size") == "medium", "turning the thumbnail off lost its size")


@e2e
def thumbnail_position_and_size_buttons_cycle(env):
    menu = open_display(env)
    enable(env, menu)
    first = stored_thumbnail(env)["corner"]
    menu.click("move-thumbnail")
    wait_until(lambda: stored_thumbnail(env)["corner"] != first, "the position button did not move the thumbnail")
    sizes = []
    for _ in range(3):
        previous = stored_thumbnail(env)["size"]
        menu.click("resize-thumbnail")
        wait_until(lambda: stored_thumbnail(env)["size"] != previous, "the size button did not change the size")
        sizes.append(stored_thumbnail(env)["size"])
    check(sizes == ["medium", "large", "small"], f"unexpected size cycle {sizes}")
    summary = "document.querySelector('#popup-menu .menu-thumbnail-summary').textContent"
    wait_until(lambda: menu.js(summary).startswith("Small · "),
               f"the summary did not follow the size: {menu.js(summary)!r}")


@e2e
def thumbnail_crop_is_edited_and_reset_from_popup(env):
    menu = open_display(env)
    enable(env, menu)
    menu.click("crop-thumbnail")
    menu.wait_closed("the popup stayed open over the thumbnail editor")
    env.pg.wait_for_selector(f"{ROOT}[data-stream-crop-thumbnail-editor]")
    drag(env, (0.6, 0.1), (0.9, 0.4))
    wait_until(lambda: env.js(f"document.querySelector('{SAVE_IN_EDITOR}')?.disabled === false"),
               "Save is not ready for the thumbnail crop")
    env.click(SAVE_IN_EDITOR)
    env.pg.wait_for_selector(CROP, state="attached")
    crop = wait_until(lambda: stored_thumbnail(env).get("crop"), "the thumbnail crop was not saved")
    check(abs(crop["x"] - 0.6) < 0.03 and abs(crop["y"] - 0.1) < 0.03, f"unexpected thumbnail crop {crop}")
    check(env.stored()["profiles"][0]["crop"]["x"] == 0.1, "editing the thumbnail changed the main crop")
    menu = env.open_menu()
    menu.show("display")
    reset_sel = menu.control("reset-thumbnail-crop")
    menu.click("reset-thumbnail-crop")
    time.sleep(0.15)
    menu.page.click(reset_sel, timeout=5000)
    wait_until(lambda: stored_thumbnail(env).get("crop") is None, "Reset did not remove the thumbnail crop")
    wait_until(lambda: menu.js("s => document.querySelector(s)?.dataset.undo === 'true'", reset_sel),
               "Reset button did not switch to undo")
    time.sleep(0.2)
    check(stored_thumbnail(env).get("crop") is None, "Double-clicking reset immediately undid the removal")
    check(menu.js("s => document.querySelector(s)?.getAttribute('aria-label')", reset_sel) == "Undo",
          "Undo button did not update its label")
    check(menu.js("s => document.querySelector(s)?.title", reset_sel) == "Undo",
          "Undo button did not update its title")
    check(menu.feedback() is None, "Reset should not show a text feedback bar")
    check(menu.js("document.querySelector('#popup-menu [data-menu=\"live-status\"]')?.textContent")
          == "Thumbnail crop removed", "Reset did not announce the removal to screen readers")
    check(env.page_feedback() is None, "Reset should not show a notice over the video while open")
    menu.page.close()
    wait_until(lambda: not env.in_content_script("() => StreamCropSession.isMenuOpen()"), "Popup did not signal close")
    check(env.page_feedback() is None, "Reset should not show a notice over the video after closing the popup")
    menu = env.open_menu()
    menu.show("display")
    wait_until(lambda: menu.js("s => document.querySelector(s)?.dataset.undo === 'true'", reset_sel),
               "Undo state did not persist after reopening the popup")
    check(menu.js("document.querySelector('#popup-menu [data-menu=\"live-status\"]')?.textContent") == "",
          "Reopening the popup re-announced the removal")
    menu.click("reset-thumbnail-crop")
    wait_until(lambda: stored_thumbnail(env).get("crop") == crop, "Undo did not restore the thumbnail crop")
    wait_until(lambda: menu.js("s => document.querySelector(s)?.dataset.undo === 'false'", reset_sel),
               "Reset button did not return to its default state after undo")
    time.sleep(0.45)
    menu.click("reset-thumbnail-crop")
    wait_until(lambda: menu.js("s => document.querySelector(s)?.dataset.undo === 'true'", reset_sel),
               "Second reset did not switch to undo")
    menu.click("resize-thumbnail")
    wait_until(lambda: menu.js("s => document.querySelector(s)?.dataset.undo === 'false'", reset_sel),
               "Resizing the thumbnail did not cancel undo")
    check(menu.js("s => document.querySelector(s)?.disabled === true", reset_sel),
          "Reset button should be disabled after undo is cancelled")


@e2e
def thumbnail_undo_expires_after_timeout(env):
    store = profile_store(["One"])
    store["profiles"][0]["thumbnail"] = {
        "enabled": True, "size": "small", "corner": "bottom-right",
        "crop": {"x": 0.6, "y": 0.1, "width": 0.3, "height": 0.3}
    }
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    menu = env.open_menu()
    menu.show("display")
    reset_sel = menu.control("reset-thumbnail-crop")
    menu.click("reset-thumbnail-crop")
    wait_until(lambda: menu.js("s => document.querySelector(s)?.dataset.undo === 'true'", reset_sel),
               "Reset button did not switch to undo")
    wait_until(lambda: menu.js("s => document.querySelector(s)?.dataset.undo === 'false'", reset_sel),
               "Undo did not expire after 8 seconds", timeout=10.0)
    check(stored_thumbnail(env).get("crop") is None, "Expired undo should keep the crop removed")
    check(menu.js("s => document.querySelector(s)?.disabled === true", reset_sel),
          "Reset button should be disabled after undo expires")


@e2e
def profile_saved_with_two_thumbnails_keeps_the_enabled_one(env):
    store = profile_store(["One"])
    kept = {"enabled": True, "size": "large", "corner": "top-left",
            "crop": {"x": 0.6, "y": 0.1, "width": 0.3, "height": 0.3}}
    store["profiles"][0]["thumbnail"] = {"enabled": False, "size": "small", "corner": "bottom-right", "crop": None}
    store["profiles"][0]["secondaryThumbnail"] = kept
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    menu = env.open_menu()
    menu.show("display")
    check(menu.page.locator(".menu-thumbnail").count() == 1, "Display should have one thumbnail")
    wait_until(lambda: visible(env, IMAGE), "the thumbnail that was on did not appear")
    check(env.js(f"document.querySelector('{IMAGE}').dataset.streamCropThumbnailCorner") == "top-left",
          "the thumbnail did not keep its corner")
    menu.click("resize-thumbnail")
    wait_until(lambda: stored_thumbnail(env) == {**kept, "size": "small"},
               f"the thumbnail that was on was not saved as the only one: {stored_thumbnail(env)}")
    check("secondaryThumbnail" not in env.stored()["profiles"][0], "the second thumbnail is still stored")
