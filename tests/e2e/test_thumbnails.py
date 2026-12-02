from harness import CROP, EDITOR, ROOT, check, e2e, profile_store, wait_until
from test_crop import drag

A = "thumbnail"
B = "secondaryThumbnail"
IMAGE = {A: f"{ROOT} > [data-stream-crop-thumbnail]", B: f"{ROOT} > [data-stream-crop-secondary-thumbnail]"}
SAVE_IN_EDITOR = f"{EDITOR} [data-stream-crop-button=\"primary\"]"


def stored_thumbnail(env, which):
    return env.stored()["profiles"][0].get(which) or {}


def open_display(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    menu.show("display")
    return menu


def visible(env, selector):
    return env.js(f"(() => {{ const e = document.querySelector('{selector}'); return !!e && !e.hidden; }})()")


def enable(env, menu, which):
    menu.click("thumbnail-toggle", which)
    wait_until(lambda: stored_thumbnail(env, which).get("enabled") is True, f"{which} was not turned on")


@e2e
def thumbnail_toggle_shows_and_hides_it_keeping_settings(env):
    menu = open_display(env)
    check(not visible(env, IMAGE[A]), "thumbnail A should start hidden")
    check(menu.js("s => document.querySelector(s).disabled", menu.control("resize-thumbnail", A)),
          "a hidden thumbnail should not offer its tools")
    enable(env, menu, A)
    wait_until(lambda: visible(env, IMAGE[A]), "thumbnail A did not appear")
    menu.click("resize-thumbnail", A)
    wait_until(lambda: stored_thumbnail(env, A).get("size") == "medium", "the size change was not saved")
    menu.click("thumbnail-toggle", A)
    wait_until(lambda: stored_thumbnail(env, A).get("enabled") is False, "thumbnail A was not turned off")
    wait_until(lambda: not visible(env, IMAGE[A]), "thumbnail A stayed visible")
    check(stored_thumbnail(env, A).get("size") == "medium", "turning the thumbnail off lost its size")


@e2e
def thumbnail_position_and_size_buttons_cycle(env):
    menu = open_display(env)
    enable(env, menu, A)
    first = stored_thumbnail(env, A)["corner"]
    menu.click("move-thumbnail", A)
    wait_until(lambda: stored_thumbnail(env, A)["corner"] != first, "the position button did not move the thumbnail")
    sizes = []
    for _ in range(3):
        previous = stored_thumbnail(env, A)["size"]
        menu.click("resize-thumbnail", A)
        wait_until(lambda: stored_thumbnail(env, A)["size"] != previous, "the size button did not change the size")
        sizes.append(stored_thumbnail(env, A)["size"])
    check(sizes == ["medium", "large", "small"], f"unexpected size cycle {sizes}")
    summary = "document.querySelector('#popup-menu .menu-thumbnail[data-target=\"thumbnail\"] .menu-thumbnail-summary').textContent"
    wait_until(lambda: menu.js(summary).startswith("Small · "),
               f"the summary did not follow the size: {menu.js(summary)!r}")


@e2e
def thumbnail_crop_is_edited_and_reset_from_popup(env):
    menu = open_display(env)
    enable(env, menu, A)
    menu.click("crop-thumbnail", A)
    menu.wait_closed("the popup stayed open over the thumbnail editor")
    env.pg.wait_for_selector(f"{ROOT}[data-stream-crop-thumbnail-editor=\"thumbnail\"]")
    drag(env, (0.6, 0.1), (0.9, 0.4))
    wait_until(lambda: env.js(f"document.querySelector('{SAVE_IN_EDITOR}')?.disabled === false"),
               "Save is not ready for the thumbnail crop")
    env.click(SAVE_IN_EDITOR)
    env.pg.wait_for_selector(CROP, state="attached")
    crop = wait_until(lambda: stored_thumbnail(env, A).get("crop"), "the thumbnail crop was not saved")
    check(abs(crop["x"] - 0.6) < 0.03 and abs(crop["y"] - 0.1) < 0.03, f"unexpected thumbnail crop {crop}")
    check(env.stored()["profiles"][0]["crop"]["x"] == 0.1, "editing the thumbnail changed the main crop")
    menu = env.open_menu()
    menu.show("display")
    menu.click("reset-thumbnail-crop", A)
    wait_until(lambda: stored_thumbnail(env, A).get("crop") is None, "Reset did not remove the thumbnail crop")


@e2e
def second_thumbnail_takes_a_different_corner(env):
    menu = open_display(env)
    enable(env, menu, A)
    enable(env, menu, B)
    wait_until(lambda: visible(env, IMAGE[A]) and visible(env, IMAGE[B]), "both thumbnails should be visible")
    corners = (stored_thumbnail(env, A)["corner"], stored_thumbnail(env, B)["corner"])
    check(corners[0] != corners[1], f"the thumbnails share a corner: {corners}")
    boxes = env.js(f"""[...document.querySelectorAll('{IMAGE[A]}, {IMAGE[B]}')]
      .map(e => {{ const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }})""")
    (a, b) = boxes
    overlap = a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]
    check(not overlap, f"the thumbnails overlap: {boxes}")


@e2e
def thumbnail_letters_show_on_the_video_while_display_is_open(env):
    menu = open_display(env)
    enable(env, menu, A)
    marker = f"getComputedStyle(document.querySelector('{IMAGE[A]} [data-stream-crop-thumbnail-marker]')).display"
    wait_until(lambda: env.js(marker) == "block", "the letter did not appear on the thumbnail")
    menu.click("back")
    wait_until(lambda: env.js(marker) == "none", "the letter stayed after leaving the display screen")
    menu.show("display")
    wait_until(lambda: env.js(marker) == "block", "the letter did not come back with the display screen")
    menu.page.close()
    wait_until(lambda: env.js(marker) == "none", "the letter stayed after the popup closed")
