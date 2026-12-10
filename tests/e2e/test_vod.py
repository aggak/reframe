from harness import ROOT, check, e2e, profile_store, wait_until

VOD = "/videos/2953504198"


@e2e
def vod_opens_the_profile_saved_on_the_live_channel(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch(VOD)
    menu = env.open_menu()
    check(menu.js("document.querySelector('#popup-context').textContent") == "canala",
          "the popup should name the VOD channel")
    check(env.stream_visible() == "false", "the enlarged view should replace the video")
    check(set(env.sw.evaluate("chrome.storage.local.get(null).then(Object.keys)")) == {"__stream_crop_profile:canala"},
          "opening the VOD should not create another profile key")
    env.close_crop()


@e2e
def vod_waits_for_the_channel_before_opening(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch(VOD)
    env.js("__setChannelInfo(null)")
    menu = env.open_menu(expect="loading")
    wait_until(lambda: menu.view() == "loading", "the popup should wait for the VOD channel")
    env.pg.wait_for_timeout(600)
    check(menu.view() == "loading" and not env.exists(ROOT), "Reframe opened before the channel was known")
    env.js("__setChannelInfo('canala')")
    menu.wait_view("home", "the popup did not open once the channel appeared")
    env.pg.wait_for_selector(f"{ROOT}[data-stream-crop-stream-visible]", state="attached")
    env.wait_drawing()


@e2e
def vod_without_profile_asks_for_a_frame_on_its_channel(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch(VOD + "?channel=canalb")
    menu = env.open_menu(expect="empty")
    check(menu.js("document.querySelector('#popup-context').textContent") == "canalb",
          "the popup should name the VOD channel")
    check(not env.exists(ROOT), "nothing should cover the video before a frame is chosen")


@e2e
def vod_auto_starts_when_the_channel_appears(env):
    env.seed({"__stream_crop_profile:canalb": profile_store(["One"], auto_start=True)})
    env.open_twitch(VOD + "?channel=canalb")
    env.pg.wait_for_selector(f"{ROOT}[data-stream-crop-stream-visible]", state="attached", timeout=8000)
    env.wait_drawing()


@e2e
def vod_navigation_ignores_stale_channel_info_and_switches_when_updated(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"]),
              "__stream_crop_profile:canalb": profile_store(["Bee"], auto_start=True)})
    env.open_twitch("/canala")
    env.js("__setChannelInfo('canala')")
    env.open_crop()
    env.js(f"window.__goto('{VOD}', true)")
    wait_until(lambda: env.js(f"document.querySelector('{ROOT}')?.hidden === true"),
               "Reframe kept showing the previous channel on the VOD while channel info was stale")
    env.pg.wait_for_timeout(600)
    check(env.js(f"document.querySelector('{ROOT}')?.hidden === true"),
          "Reframe reappeared with the stale channel on the VOD")
    env.js("__setChannelInfo('canalb')")
    wait_until(lambda: (env.menu_state() or {}).get("channel") == "canalb",
               "Reframe did not switch to the VOD channel once channel info updated", timeout=8)
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "expected one overlay")
    env.wait_drawing()


@e2e
def vod_opens_when_existing_channel_link_changes_only_href(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch(VOD)
    env.js("__setChannelInfo('directory')")
    menu = env.open_menu(expect="loading")
    wait_until(lambda: menu.view() == "loading", "the popup should wait while the VOD link points to directory")
    env.pg.wait_for_timeout(400)
    check(menu.view() == "loading" and not env.exists(ROOT),
          "Reframe opened while the VOD link pointed to directory")
    env.js("document.querySelector('#__channel_info a').setAttribute('href', '/canala')")
    menu.wait_view("home", "the popup did not open after only the VOD link href changed")
    check(menu.js("document.querySelector('#popup-context').textContent") == "canala",
          "the popup should name the VOD channel")
    env.pg.wait_for_selector(f"{ROOT}[data-stream-crop-stream-visible]", state="attached")
    env.wait_drawing()


@e2e
def vod_keeps_auto_start_suppressed_while_channel_loads(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"], auto_start=True)})
    env.open_twitch("/canala")
    env.pg.wait_for_selector(f"{ROOT}[data-stream-crop-stream-visible]", state="attached")
    env.close_crop()
    env.js(f"window.__goto('{VOD}', true)")
    env.pg.wait_for_timeout(1000)
    env.js("__setChannelInfo('canala')")
    env.pg.wait_for_timeout(1500)
    check(not env.exists(ROOT), "Reframe reopened on the same channel VOD after being closed by hand")
