import time

from harness import ROOT, check, e2e, profile_store, wait_until

COUNT = f"document.querySelectorAll('{ROOT}').length"
ROOT_PARENT = f"document.querySelector('{ROOT}').parentElement.id || document.querySelector('{ROOT}').parentElement.tagName"


@e2e
def channel_change_reopens_profile_with_auto_start(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"]),
              "__stream_crop_profile:canalb": profile_store(["Bee"], auto_start=True)})
    env.open_twitch()
    env.open_crop()
    env.js("window.__goto('/canalb', true)")
    wait_until(lambda: (env.send({"type": "get-profile-state"}).get("state") or {}).get("channel") == "canalb",
               "Reframe did not reopen on the new channel", timeout=8)
    check(env.js(COUNT) == 1, f"expected one overlay, found {env.js(COUNT)}")
    env.wait_drawing()
    env.close_menu()
    env.click(f"{ROOT} [data-stream-crop-close]")
    wait_until(lambda: env.js(COUNT) == 0, "Reframe did not close on the new channel")


@e2e
def channel_change_closes_without_auto_start(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"]),
              "__stream_crop_profile:canalb": profile_store(["Bee"])})
    env.open_twitch()
    env.open_crop()
    env.js("window.__goto('/canalb', true)")
    wait_until(lambda: env.js(COUNT) == 0, "Reframe stayed open on a channel without automatic start", timeout=8)
    time.sleep(1.5)
    check(env.js(COUNT) == 0, "Reframe reopened on a channel without automatic start")


@e2e
def leaving_channel_hides_overlay_and_returning_restores_it(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.close_menu()
    env.js("window.__goto('/directory', false)")
    wait_until(lambda: env.js(f"document.querySelector('{ROOT}').hidden"), "the overlay stayed visible off the channel")
    hidden_frame = env.frame_hash()
    env.js("window.scrollTo(0, 200)")
    env.js("window.dispatchEvent(new Event('resize'))")
    env.js("document.getElementById('chat').scrollTop = 300")
    env.js("document.dispatchEvent(new Event('fullscreenchange'))")
    env.wait_frames(10)
    check(env.js(ROOT_PARENT) != "player", "the overlay moved back into the player off the channel")
    check(env.js(f"document.querySelector('{ROOT}').hidden"), "the overlay reappeared after scrolling off the channel")
    check(env.frame_hash() == hidden_frame, "the hidden overlay kept drawing off the channel")
    player_style = env.js("document.getElementById('player').getAttribute('style')")
    check("isolation" not in player_style, f"the player kept Reframe styles: {player_style}")
    env.js("document.body.focus()")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.js("window.__escapes") == 1, "Escape did not reach the page off the channel")
    env.js("window.scrollTo(0, 0)")
    env.js("window.__goto('/canala', false)")
    wait_until(lambda: not env.js(f"document.querySelector('{ROOT}').hidden"),
               "the overlay did not come back on the channel", timeout=8)
    wait_until(lambda: env.js(ROOT_PARENT) == "player", "the overlay did not return to the player")
    check(env.stream_visible() == "false", "the enlarged view should be back")
    env.wait_drawing()


@e2e
def leaving_channel_from_full_stream_releases_the_page(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.close_menu()
    env.click("[data-stream-crop-watch-stream]")
    wait_until(lambda: env.stream_visible() == "true", "the full stream did not appear")
    env.js("window.__goto('/directory', false)")
    wait_until(lambda: env.js(f"document.querySelector('{ROOT}').hidden"), "the overlay stayed visible off the channel")
    env.js("document.body.focus()")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.js("window.__escapes") == 1, "Escape did not reach the page off the channel")


@e2e
def menu_reopens_after_fullscreen_change_in_crop(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    wait_until(env.menu_open, "the menu did not open")
    env.js(f"document.body.append(document.querySelector('{ROOT}'))")
    check(not env.menu_open(), "moving the overlay should close the menu popover")
    env.js("document.dispatchEvent(new Event('fullscreenchange'))")
    wait_until(env.menu_open, "the menu did not reopen after fullscreenchange")


@e2e
def menu_reopens_after_fullscreen_change_without_profile(env):
    env.open_twitch()
    env.open_crop(expect="empty")
    wait_until(env.menu_open, "the menu did not open")
    env.js(f"document.body.append(document.querySelector('{ROOT}'))")
    check(not env.menu_open(), "moving the overlay should close the menu popover")
    env.js("document.dispatchEvent(new Event('fullscreenchange'))")
    wait_until(env.menu_open, "the menu did not reopen after fullscreenchange")
    check(env.js(f"document.querySelector('{ROOT}').parentElement.tagName") == "HTML",
          "the overlay should go back to the document")
