import time

from harness import EDITOR, ROOT, check, e2e, profile_store, wait_until

COUNT = f"document.querySelectorAll('{ROOT}').length"
ROOT_PARENT = f"document.querySelector('{ROOT}').parentElement.id || document.querySelector('{ROOT}').parentElement.tagName"


@e2e
def channel_change_reopens_profile_with_auto_start(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"]),
              "__stream_crop_profile:canalb": profile_store(["Bee"], auto_start=True)})
    env.open_twitch()
    env.open_crop()
    env.js("window.__goto('/canalb', true)")
    wait_until(lambda: (env.menu_state() or {}).get("channel") == "canalb",
               "Reframe did not reopen on the new channel", timeout=8)
    check(env.js(COUNT) == 1, f"expected one overlay, found {env.js(COUNT)}")
    env.wait_drawing()
    env.close_crop()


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
    env.click("[data-stream-crop-watch-stream]")
    wait_until(lambda: env.stream_visible() == "true", "the full stream did not appear")
    env.js("window.__goto('/directory', false)")
    wait_until(lambda: env.js(f"document.querySelector('{ROOT}').hidden"), "the overlay stayed visible off the channel")
    env.js("document.body.focus()")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.js("window.__escapes") == 1, "Escape did not reach the page off the channel")


@e2e
def popup_follows_the_channel_when_the_page_navigates(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"]),
              "__stream_crop_profile:canalb": profile_store(["Bee"], auto_start=True)})
    env.open_twitch()
    menu = env.open_menu()
    context = "document.querySelector('#popup-context').textContent"
    check(menu.js(context) == "canala", "the popup should name the first channel")
    env.js("window.__goto('/canalb', true)")
    wait_until(lambda: menu.view() == "home" and menu.js(context) == "canalb",
               "the popup did not follow Reframe to the new channel", timeout=8)
    check(menu.js("document.querySelector('#popup-menu .menu-row-value').textContent") == "Bee",
          "the popup kept the profile of the previous channel")


@e2e
def popup_closes_when_reframe_closes_on_another_channel(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"]),
              "__stream_crop_profile:canalb": profile_store(["Bee"])})
    env.open_twitch()
    menu = env.open_menu()
    env.js("window.__goto('/canalb', true)")
    wait_until(lambda: env.js(COUNT) == 0, "Reframe stayed open on a channel without automatic start", timeout=8)
    menu.wait_closed("the popup kept showing a menu for a closed view")


@e2e
def empty_popup_does_not_offer_a_frame_for_another_channel(env):
    saved = profile_store(["Bee", "Two"])
    env.seed({"__stream_crop_profile:canalb": saved})
    env.open_twitch()
    menu = env.open_menu(expect="empty")
    env.js("window.__goto('/canalb', true)")
    menu.wait_closed("the popup kept offering to select a frame from the previous channel")
    check(not env.exists(EDITOR), "the editor opened on the new channel")
    check(env.stored("canalb") == saved, "the new channel's saved profiles changed")
    reopened = env.open_menu()
    check(reopened.js("document.querySelector('#popup-context').textContent") == "canalb",
          "reopening the popup did not load the new channel's profiles")


@e2e
def stale_frame_command_is_rejected_on_another_channel(env):
    saved = profile_store(["Bee", "Two"])
    env.seed({"__stream_crop_profile:canalb": saved})
    env.open_twitch("/canalb")
    env.in_content_script("""() => StreamCropSession.setIdleMenuState({ view: "empty", channel: "canala" })""")
    result = env.sw_tab_call("""new Promise(resolve => {
      const port = chrome.tabs.connect(tab.id, { name: StreamCropCore.MENU_PORT_NAME });
      port.onDisconnect.addListener(() => resolve(null));
      port.onMessage.addListener(message => {
        if (message.type === "state") {
          if (message.state.channel === "canala") {
            port.postMessage({ type: "command", command: "select-frame", id: 1 });
          } else {
            resolve(null);
            port.disconnect();
          }
        } else if (message.type === "result") {
          resolve(message.result);
          port.disconnect();
        }
      });
    })""")
    check(result == {"ok": False, "reason": "not-ready"},
          "the stale command was not rejected")
    check(not env.exists(EDITOR), "the stale command opened the frame editor")
    check(env.stored("canalb") == saved, "the new channel's saved profiles changed")
