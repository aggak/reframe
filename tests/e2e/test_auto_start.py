import time

from harness import CROP, ROOT, check, e2e, profile_store, wait_until

COUNT = f"document.querySelectorAll('{ROOT}').length"
AUTO_START = "document.querySelector('#popup-menu [data-menu=\"auto-start\"]').checked"
RETRY_WINDOW = 2.0


def assert_stays_closed(env, message):
    time.sleep(RETRY_WINDOW)
    check(env.js(COUNT) == 0, message)


def reload(env):
    env.pg.reload()
    env.pg.wait_for_function("document.getElementById('v').videoWidth > 0")
    wait_until(env.content_script_ready, "content script did not load after reload")


@e2e
def auto_start_opens_profile_when_page_loads(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"], auto_start=True)})
    env.open_twitch()
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    check(env.js(COUNT) == 1, "automatic start should open one overlay")


@e2e
def auto_start_does_not_reopen_after_closing_by_hand(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"], auto_start=True),
              "__stream_crop_profile:canalb": profile_store(["Bee"], auto_start=True)})
    env.open_twitch()
    env.pg.wait_for_selector(CROP, state="attached")
    env.close_crop()
    env.js("window.__goto('/canala', true)")
    assert_stays_closed(env, "Reframe reopened on the same channel after being closed by hand")
    check(env.stored()["autoStart"] is True, "closing should not turn automatic start off")
    env.js("window.__goto('/canalb', true)")
    wait_until(lambda: (env.menu_state() or {}).get("channel") == "canalb",
               "automatic start did not open on another channel", timeout=8)
    env.js("window.__goto('/canala', true)")
    wait_until(lambda: (env.menu_state() or {}).get("channel") == "canala",
               "automatic start did not open again after coming back to the channel", timeout=8)
    check(env.js(COUNT) == 1, "there should be one overlay")


@e2e
def turning_on_auto_start_opens_on_next_load(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    menu.show("profiles")
    check(menu.js(AUTO_START) is False, "automatic start should start off")
    menu.click("auto-start")
    wait_until(lambda: env.stored()["autoStart"] is True, "turning on automatic start was not saved")
    menu.page.close()
    reload(env)
    env.pg.wait_for_selector(CROP, state="attached")


@e2e
def turning_off_auto_start_keeps_next_load_closed(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"], auto_start=True)})
    env.open_twitch()
    env.pg.wait_for_selector(CROP, state="attached")
    menu = env.open_menu()
    menu.show("profiles")
    check(menu.js(AUTO_START) is True, "automatic start should show as on")
    menu.click("auto-start")
    wait_until(lambda: env.stored()["autoStart"] is False, "turning off automatic start was not saved")
    menu.page.close()
    reload(env)
    assert_stays_closed(env, "Reframe opened by itself with automatic start off")
