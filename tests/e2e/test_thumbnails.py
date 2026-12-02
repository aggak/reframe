from harness import ROOT, check, e2e, profile_store, wait_until
from test_crop import drag

MENU = f"{ROOT} [data-stream-crop-control-panel]"
A = "thumbnail"
B = "secondary-thumbnail"
STORED = {A: "thumbnail", B: "secondaryThumbnail"}
EDITOR = f"{ROOT}[data-stream-crop-frame-editor]"
SAVE_IN_EDITOR = f"{EDITOR} [data-stream-crop-button=\"primary\"]"


def control(which, part=""):
    return f"{MENU} [data-stream-crop-{which}{'-' + part if part else ''}]"


def image(which):
    return f"{ROOT} > [data-stream-crop-{which}]"


def stored_thumbnail(env, which):
    return env.stored()["profiles"][0].get(STORED[which]) or {}


def open_display(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.open_menu_view("display")


def visible(env, selector):
    return env.js(f"(() => {{ const e = document.querySelector('{selector}'); return !!e && !e.hidden; }})()")


def enable(env, which):
    env.click(control(which, "toggle"))
    wait_until(lambda: stored_thumbnail(env, which).get("enabled") is True, f"{which} was not turned on")


@e2e
def thumbnail_toggle_shows_and_hides_it_keeping_settings(env):
    open_display(env)
    check(not visible(env, image(A)), "thumbnail A should start hidden")
    enable(env, A)
    wait_until(lambda: visible(env, image(A)), "thumbnail A did not appear")
    env.click(control(A, "size"))
    wait_until(lambda: stored_thumbnail(env, A).get("size") == "medium", "the size change was not saved")
    env.click(control(A, "toggle"))
    wait_until(lambda: stored_thumbnail(env, A).get("enabled") is False, "thumbnail A was not turned off")
    wait_until(lambda: not visible(env, image(A)), "thumbnail A stayed visible")
    check(stored_thumbnail(env, A).get("size") == "medium", "turning the thumbnail off lost its size")


@e2e
def thumbnail_position_and_size_buttons_cycle(env):
    open_display(env)
    enable(env, A)
    first = stored_thumbnail(env, A)["corner"]
    env.click(control(A, "position"))
    wait_until(lambda: stored_thumbnail(env, A)["corner"] != first, "the position button did not move the thumbnail")
    sizes = []
    for _ in range(3):
        previous = stored_thumbnail(env, A)["size"]
        env.click(control(A, "size"))
        wait_until(lambda: stored_thumbnail(env, A)["size"] != previous, "the size button did not change the size")
        sizes.append(stored_thumbnail(env, A)["size"])
    check(sizes == ["medium", "large", "small"], f"unexpected size cycle {sizes}")
    summary = env.js(f"document.querySelector('{MENU} #__stream_crop_root_thumbnail_summary').textContent")
    check(summary.startswith("Small · "), f"the summary did not follow the size: {summary!r}")


@e2e
def thumbnail_crop_is_edited_and_reset_from_menu(env):
    open_display(env)
    enable(env, A)
    env.click(control(A, "edit"))
    env.pg.wait_for_selector(f"{ROOT}[data-stream-crop-thumbnail-editor=\"thumbnail\"]")
    drag(env, (0.6, 0.1), (0.9, 0.4))
    wait_until(lambda: env.js(f"document.querySelector('{SAVE_IN_EDITOR}')?.disabled === false"),
               "Save is not ready for the thumbnail crop")
    env.click(SAVE_IN_EDITOR)
    env.pg.wait_for_selector(f"{ROOT} [data-stream-crop-layout-toggle]", state="attached")
    crop = wait_until(lambda: stored_thumbnail(env, A).get("crop"), "the thumbnail crop was not saved")
    check(abs(crop["x"] - 0.6) < 0.03 and abs(crop["y"] - 0.1) < 0.03, f"unexpected thumbnail crop {crop}")
    check(env.stored()["profiles"][0]["crop"]["x"] == 0.1, "editing the thumbnail changed the main crop")
    env.open_menu_view("display")
    env.click(control(A, "reset"))
    wait_until(lambda: stored_thumbnail(env, A).get("crop") is None, "Reset did not remove the thumbnail crop")


@e2e
def second_thumbnail_takes_a_different_corner(env):
    open_display(env)
    enable(env, A)
    enable(env, B)
    wait_until(lambda: visible(env, image(A)) and visible(env, image(B)), "both thumbnails should be visible")
    corners = (stored_thumbnail(env, A)["corner"], stored_thumbnail(env, B)["corner"])
    check(corners[0] != corners[1], f"the thumbnails share a corner: {corners}")
    boxes = env.js(f"""[...document.querySelectorAll('{ROOT} > [data-stream-crop-thumbnail], {ROOT} > [data-stream-crop-secondary-thumbnail]')]
      .map(e => {{ const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }})""")
    (a, b) = boxes
    overlap = a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]
    check(not overlap, f"the thumbnails overlap: {boxes}")
