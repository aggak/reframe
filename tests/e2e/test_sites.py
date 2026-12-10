from harness import CROP, ROOT, Menu, check, e2e, profile_store, wait_until, with_site_access

YOUTUBE_KEY = "__stream_crop_profile:youtube/@canala"
KICK_KEY = "__stream_crop_profile:kick/canala"
KICK_VOD = "/canala/videos/01a25ae5-98b0-7b5d-8bf7-6a8ac6908ae5"
UNKNOWN_TAB_ID = 2147480000


def context(menu):
    return menu.js("document.querySelector('#popup-context').textContent")


def stored_keys(env):
    return set(env.sw.evaluate("chrome.storage.local.get(null).then(Object.keys)"))


@e2e
@with_site_access
def youtube_video_opens_the_profile_of_its_channel(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    menu = env.open_menu()
    check(context(menu) == "@CanalA", f"the popup should name the YouTube channel, got {context(menu)!r}")
    check(env.stream_visible() == "false", "the enlarged view should replace the video")
    check(stored_keys(env) == {YOUTUBE_KEY}, "opening the video should not create another profile key")
    env.close_crop()


@e2e
@with_site_access
def youtube_live_handle_uses_the_same_profile(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"], auto_start=True)})
    env.open_site("youtube", "/@CanalA/live?owner=/@Outro")
    env.pg.wait_for_selector(CROP, state="attached", timeout=8000)
    env.wait_drawing()
    check((env.menu_state() or {}).get("channel") == "@CanalA", "the live page should use the handle in the URL")


@e2e
@with_site_access
def youtube_navigation_waits_for_the_owner_of_the_new_video(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"]),
              "__stream_crop_profile:youtube/@canalb": profile_store(["Bee"], auto_start=True)})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    env.open_crop()
    env.js("window.__goto('/watch?v=AAAAAAAAAAA', '/@CanalB', 900)")
    wait_until(lambda: env.js(f"document.querySelector('{ROOT}')?.hidden === true"),
               "Reframe kept the previous channel while the page still showed the old owner")
    env.pg.wait_for_timeout(400)
    check(env.js(f"document.querySelector('{ROOT}')?.hidden === true"),
          "Reframe used the owner of the previous video")
    wait_until(lambda: (env.menu_state() or {}).get("channel") == "@CanalB",
               "Reframe did not switch to the channel of the new video", timeout=8)
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "expected one overlay")
    env.wait_drawing()


@e2e
@with_site_access
def youtube_ad_shows_the_full_video_and_returns_after(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    env.open_crop()
    env.js("window.__showAd()")
    wait_until(lambda: env.stream_visible() == "true", "the YouTube ad did not show the full video")
    env.js("window.__hideAd()")
    wait_until(lambda: env.stream_visible() == "false", "the enlarged view did not return after the ad")
    env.wait_drawing()


@e2e
@with_site_access
def youtube_mute_uses_the_player_button(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    env.js("() => { window.__muteClicks = 0; document.querySelector('.ytp-mute-button')"
           ".addEventListener('click', () => window.__muteClicks++); }")
    menu = env.open_menu()
    menu.send("toggle-mute")
    wait_until(lambda: env.js("window.__muteClicks") == 1, "muting did not use the YouTube button")
    check(env.js("document.getElementById('v').muted") is False, "the YouTube button should change the sound")


@e2e
@with_site_access
def kick_live_and_vod_share_the_channel_profile(env):
    env.seed({KICK_KEY: profile_store(["One"])})
    env.open_site("kick", "/CanalA")
    menu = env.open_menu()
    check(context(menu) == "canala", f"the popup should name the Kick channel, got {context(menu)!r}")
    env.close_crop()
    env.open_site("kick", KICK_VOD)
    menu = env.open_menu()
    check(context(menu) == "canala", "the Kick VOD should use the channel profile")
    check(stored_keys(env) == {KICK_KEY}, "the Kick VOD should not create another profile key")


@e2e
@with_site_access
def same_channel_name_on_another_site_starts_without_profile(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"], auto_start=True)})
    env.open_site("kick", "/canala")
    menu = env.open_menu(expect="empty")
    check(context(menu) == "canala", "the popup should name the Kick channel")
    check(not env.exists(ROOT), "a Twitch profile should not open on Kick")


@e2e
@with_site_access
def revoking_and_allowing_site_access_updates_the_scripts(env):
    check(env.has_site_access("youtube"), "the test copy should start with access to YouTube")
    ids = {script["id"] for script in env.registered_scripts()}
    check(ids == {"reframe-site-youtube", "reframe-site-kick"}, f"unexpected registered scripts {ids}")
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    tab_id = env.sw_tab_call("tab.id")

    env.set_site_access("youtube", False)
    check(not env.has_site_access("youtube"), "access to YouTube was not removed")
    wait_until(lambda: {s["id"] for s in env.registered_scripts()} == {"reframe-site-kick"},
               "the YouTube script stayed registered after access was removed")
    result = env.sw.evaluate("id => sendCropMessageToTab(id, {type: 'open-crop'})", tab_id)
    check(result.get("ok") is False, f"a shortcut without access should do nothing, got {result}")

    env.pg.reload()
    env.pg.wait_for_function("document.getElementById('v').videoWidth > 0")
    env.pg.wait_for_timeout(500)
    check(not env.js("globalThis.__streamCropLoaded === true"), "Reframe should not load without access")

    env.set_site_access("youtube", True)
    wait_until(lambda: {s["id"] for s in env.registered_scripts()} == {"reframe-site-youtube", "reframe-site-kick"},
               "the YouTube script was not registered again")
    wait_until(env.content_script_ready, "Reframe did not start on the open YouTube tab after access was allowed")
    env.pg.reload()
    env.pg.wait_for_function("document.getElementById('v').videoWidth > 0")
    wait_until(env.content_script_ready, "the registered script did not load after a reload")


@e2e
def popup_asks_chrome_for_the_chosen_site(env):
    with env.ctx.expect_page() as created:
        env.sw.evaluate("chrome.windows.create({url: 'about:blank', type: 'popup', focused: false}).then(() => true)")
    page = env.watch(created.value)
    page.add_init_script(
        "const fakeTab = {id: %d, url: 'https://example.com/'};"
        "chrome.tabs.query = async () => [fakeTab];"
        "window.__requests = []; window.__answer = false;"
        "chrome.permissions.request = async (request) => { window.__requests.push(request); return window.__answer; };"
        % UNKNOWN_TAB_ID)
    page.goto(f"chrome-extension://{env.extension_id}/src/popup/popup.html")
    wait_until(lambda: page.evaluate("document.querySelector('.status').dataset.state") == "error",
               "the popup did not show where Reframe works")
    buttons = page.evaluate("[...document.querySelectorAll('#site-access button')].filter(b => !b.hidden)"
                            ".map(b => b.textContent)")
    check(buttons == ["Allow YouTube", "Allow Kick"], f"unexpected access buttons {buttons}")

    page.click("#site-access button[data-site=kick]")
    wait_until(lambda: page.evaluate("document.querySelector('#popup-title').textContent") == "Access not allowed",
               "the popup did not explain that access was refused")
    check(page.evaluate("window.__requests") == [{"origins": ["https://kick.com/*"]}],
          f"unexpected request {page.evaluate('window.__requests')}")
    description = page.evaluate("document.querySelector('#popup-description').textContent")
    check(description == "Without access to Kick, Reframe cannot enlarge its videos.", f"unexpected text {description!r}")
    check(page.evaluate("document.activeElement?.dataset.site") == "kick", "focus should stay on the Kick button")

    page.evaluate("window.__answer = true")
    page.click("#site-access button[data-site=youtube]")
    wait_until(lambda: page.evaluate("document.querySelector('#popup-title').textContent") == "Open a stream or video",
               "the popup did not try again after access was allowed")
    check(page.evaluate("window.__requests.length") == 2, "the second click should ask Chrome again")


@e2e
@with_site_access
def youtube_volume_uses_the_player_and_unmutes(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    check(env.js("document.getElementById('v').muted") is True, "the fake video should start muted")
    menu = env.open_menu()
    menu.send("set-volume", {"value": 0.3})
    wait_until(lambda: env.js("document.getElementById('v').muted") is False,
               "raising the volume did not unmute the YouTube video")
    check(env.js("window.__apiCalls") == [["setVolume", 30], ["unMute"]],
          f"unexpected player calls {env.js('window.__apiCalls')}")
    env.click("#mute")
    env.click("#mute")
    volume = env.js("document.getElementById('v').volume")
    check(abs(volume - 0.3) < 0.001, f"the YouTube player undid the volume, got {volume}")


@e2e
@with_site_access
def youtube_volume_without_the_player_api_unmutes_with_the_button(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    env.js("window.__removePlayerApi()")
    menu = env.open_menu()
    menu.send("set-volume", {"value": 0.3})
    wait_until(lambda: env.js("document.getElementById('v').muted") is False,
               "raising the volume did not unmute the YouTube video without the player API")
    wait_until(lambda: abs(env.js("document.getElementById('v').volume") - 0.3) < 0.001,
               "the volume did not reach the video without the player API")


@e2e
@with_site_access
def kick_volume_unmutes_the_video(env):
    env.seed({KICK_KEY: profile_store(["One"])})
    env.open_site("kick", "/CanalA")
    check(env.js("document.getElementById('video-player').muted") is True, "the fake video should start muted")
    menu = env.open_menu()
    menu.send("set-volume", {"value": 0.4})
    wait_until(lambda: env.js("document.getElementById('video-player').muted") is False,
               "raising the volume did not unmute the Kick video")
    volume = env.js("document.getElementById('video-player').volume")
    check(abs(volume - 0.4) < 0.001, f"unexpected Kick volume {volume}")


@e2e
@with_site_access
def youtube_captions_stay_above_the_enlarged_view(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    env.js("window.__showCaptions()")
    env.open_crop()
    on_top = env.js("""() => { const box = document.getElementById('caption').getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit?.id ?? hit?.tagName; }""")
    check(on_top == "caption", f"the captions were covered by {on_top!r}")


def revoke_and_reload(env, site, video_id):
    env.set_site_access(site, False)
    check(not env.has_site_access(site), f"access to {site} was not removed")
    env.pg.reload()
    env.pg.wait_for_function(f"document.getElementById('{video_id}').videoWidth > 0")


def script_loaded(env, tab_id):
    return env.sw.evaluate("id => chrome.scripting.executeScript({target: {tabId: id},"
                           " func: () => globalThis.__streamCropLoaded === true})"
                           ".then(([frame]) => frame.result === true, () => false)", tab_id)


def popup_waiting_for_access(env, tab_id):
    with env.ctx.expect_page() as created:
        env.sw.evaluate("chrome.windows.create({url: 'about:blank', type: 'popup', focused: false}).then(() => true)")
    page = env.watch(created.value)
    page.add_init_script(
        "const fakeTab = {id: %d};"
        "chrome.tabs.query = async () => [fakeTab];"
        "chrome.permissions.request = () => new Promise((resolve) => { window.__answer = resolve; });"
        % tab_id)
    page.goto(f"chrome-extension://{env.extension_id}/src/popup/popup.html")
    wait_until(lambda: page.evaluate("document.querySelector('.status').dataset.state") == "error",
               "the popup did not offer access")
    page.click("#site-access button[data-site=youtube]")
    wait_until(lambda: env.sw.evaluate("chrome.storage.session.get('pendingSiteAccess')")
               .get("pendingSiteAccess", {}).get("tabId") == tab_id,
               "the popup did not remember the tab waiting for access")
    return page


def count_open_crop_messages(env):
    env.sw.evaluate("""(() => { globalThis.__openCrops = 0; const send = chrome.tabs.sendMessage.bind(chrome.tabs);
      chrome.tabs.sendMessage = (tabId, message, ...rest) => {
        if (message?.type === 'open-crop') globalThis.__openCrops++;
        return send(tabId, message, ...rest); }; })()""")


@e2e
@with_site_access
def access_allowed_after_the_popup_closed_opens_reframe(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    tab_id = env.sw_tab_call("tab.id")
    revoke_and_reload(env, "youtube", "v")
    page = popup_waiting_for_access(env, tab_id)
    page.close()
    env.set_site_access("youtube", True)
    env.pg.wait_for_selector(CROP, state="attached", timeout=8000)
    env.wait_drawing()


@e2e
@with_site_access
def access_allowed_with_the_popup_open_opens_reframe_once(env):
    env.seed({YOUTUBE_KEY: profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    tab_id = env.sw_tab_call("tab.id")
    revoke_and_reload(env, "youtube", "v")
    count_open_crop_messages(env)
    page = popup_waiting_for_access(env, tab_id)
    env.set_site_access("youtube", True)
    env.pg.wait_for_selector(CROP, state="attached", timeout=8000)
    page.evaluate("window.__answer(true)")
    Menu(page).wait_view("home")
    check(env.sw.evaluate("globalThis.__openCrops") == 1,
          f"Reframe was opened {env.sw.evaluate('globalThis.__openCrops')} times")


@e2e
@with_site_access
def access_allowed_in_another_origin_form_starts_on_open_tabs(env):
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    tab_id = env.sw_tab_call("tab.id")
    revoke_and_reload(env, "youtube", "v")
    env.sw.evaluate("chrome.permissions.onAdded.removeListener(onSiteAccessAdded)")
    env.set_site_access("youtube", True)
    check(not script_loaded(env, tab_id), "Reframe started before the handler ran")
    env.sw.evaluate("onSiteAccessAdded({origins: ['*://www.youtube.com/*']})")
    wait_until(lambda: script_loaded(env, tab_id), "Reframe did not start on the open tab for another origin form")


@e2e
@with_site_access
def popup_hint_names_only_the_missing_site(env):
    env.set_site_access("kick", False)
    with env.ctx.expect_page() as created:
        env.sw.evaluate("chrome.windows.create({url: 'about:blank', type: 'popup', focused: false}).then(() => true)")
    page = env.watch(created.value)
    page.add_init_script("const fakeTab = {id: %d, url: 'https://example.com/'};"
                         "chrome.tabs.query = async () => [fakeTab];" % UNKNOWN_TAB_ID)
    page.goto(f"chrome-extension://{env.extension_id}/src/popup/popup.html")
    wait_until(lambda: page.evaluate("document.querySelector('.status').dataset.state") == "error",
               "the popup did not show where Reframe works")
    description = page.evaluate("document.querySelector('#popup-description').textContent")
    check(description.endswith(" To use it on Kick, allow access to the site once."),
          f"the hint should name only Kick, got {description!r}")
