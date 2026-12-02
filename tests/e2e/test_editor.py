from harness import ROOT, check, e2e, profile_store, wait_until

EDITOR = f"{ROOT}[data-stream-crop-frame-editor]"
SELECTION = f"{EDITOR} [data-stream-crop-selection-frame]"
SURFACE = f"{EDITOR} [data-stream-crop-selection-surface]"
VIDEO_WIDTH = 640
VIDEO_HEIGHT = 360
START = {"x": 0.1, "y": 0.2, "width": 0.4, "height": 0.4}


def open_editor(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.click(f"{ROOT} [data-stream-crop-layout-toggle]")
    env.pg.wait_for_selector(EDITOR)
    wait_until(lambda: env.js(f"document.querySelector('{SELECTION}')?.dataset.streamCropSelectionReady") == "true",
               "the saved crop was not selected in the editor")
    env.js(f"document.querySelector('{SELECTION}').focus()")


def save_with_keyboard(env):
    env.pg.keyboard.press("Control+Enter")
    env.pg.wait_for_selector(f"{ROOT} [data-stream-crop-layout-toggle]", state="attached")


def wait_crop(env, expected, message):
    def matches():
        crop = env.stored()["profiles"][0]["crop"]
        return all(abs(crop[key] - value) < 1e-6 for key, value in expected.items()) and crop
    return wait_until(matches, f"{message}: saved {env.stored()['profiles'][0]['crop']}, expected {expected}")


@e2e
def editor_keyboard_moves_and_resizes_selection(env):
    open_editor(env)
    for _ in range(3):
        env.pg.keyboard.press("Control+ArrowRight")
    env.pg.keyboard.press("ArrowDown")
    env.pg.keyboard.press("Shift+Control+ArrowRight")
    env.pg.keyboard.press("Shift+ArrowDown")
    save_with_keyboard(env)
    wait_crop(env, {"x": START["x"] + 30 / VIDEO_WIDTH, "y": START["y"] + 1 / VIDEO_HEIGHT,
                    "width": START["width"] + 10 / VIDEO_WIDTH, "height": START["height"] + 1 / VIDEO_HEIGHT},
              "the keyboard changes were not saved")


@e2e
def editor_undo_and_redo_keyboard_changes(env):
    open_editor(env)
    for _ in range(3):
        env.pg.keyboard.press("Control+ArrowRight")
    env.pg.keyboard.press("Shift+Control+ArrowDown")
    env.pg.keyboard.press("Control+z")
    env.pg.keyboard.press("Control+z")
    env.pg.keyboard.press("Control+Shift+z")
    save_with_keyboard(env)
    wait_crop(env, {"x": START["x"] + 30 / VIDEO_WIDTH, "height": START["height"]},
              "undo and redo did not restore the expected crop")


@e2e
def editor_undo_button_reverts_last_change(env):
    open_editor(env)
    env.pg.keyboard.press("Control+ArrowRight")
    env.pg.keyboard.press("Control+ArrowDown")
    undo = f"{EDITOR} [data-stream-crop-history=\"undo\"]"
    wait_until(lambda: env.js(f"!document.querySelector('{undo}').disabled"), "Undo stayed disabled after a change")
    env.click(undo)
    env.js(f"document.querySelector('{SELECTION}').focus()")
    save_with_keyboard(env)
    wait_crop(env, {"x": START["x"] + 10 / VIDEO_WIDTH, "y": START["y"]}, "Undo did not revert the last move")


@e2e
def editor_enter_suggests_a_crop_without_profile(env):
    env.open_twitch()
    env.open_crop(expect="empty")
    env.click(f"{ROOT} [data-stream-crop-select-frame]")
    env.pg.wait_for_selector(EDITOR)
    check(env.js(f"document.querySelector('{SELECTION}').dataset.streamCropSelectionReady") != "true",
          "a new editor should start without a selection")
    env.js(f"document.querySelector('{SURFACE}').focus()")
    env.pg.keyboard.press("Enter")
    wait_until(lambda: env.js(f"document.querySelector('{SELECTION}').dataset.streamCropSelectionReady") == "true",
               "Enter did not suggest a crop")
    save_with_keyboard(env)
    crop = wait_until(lambda: (env.stored() or {}).get("profiles", [{}])[0].get("crop"), "the suggested crop was not saved")
    check(0 < crop["width"] < 1 and 0 < crop["height"] < 1, f"unexpected suggested crop {crop}")
