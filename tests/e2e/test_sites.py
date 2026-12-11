from harness import CROP, ROOT, Menu, check, e2e, profile_store, wait_until, with_site_access

YOUTUBE_KEY = "__stream_crop_profile:youtube/@canala"
KICK_KEY = "__stream_crop_profile:kick/canala"
KICK_VOD = "/canala/videos/01a25ae5-98b0-7b5d-8bf7-6a8ac6908ae5"
UNKNOWN_TAB_ID = 2147480000


@e2e
def popup_without_tab_url_keeps_the_outside_site_fallback(env):
    page = env.popup({"id": UNKNOWN_TAB_ID})
    page.locator(".status[data-state=error]").wait_for()
    check(page.locator("#popup-title").inner_text() == "Open a stream or video",
          "a tab without an address should keep the outside-site fallback")
    check(page.get_by_role("link", name="Open Twitch").is_visible(),
          "a tab without an address should still offer Twitch")
    check(not page.locator("#popup-actions button:visible").count(),
          "a tab without an address should not offer access to an unidentified site")


@e2e
def temporary_tab_url_access_does_not_start_optional_sites(env):
    for site, url in (("youtube", "https://www.youtube.com/watch?v=jNQXAC9IVRw"),
                      ("kick", "https://kick.com/canala")):
        check(not env.has_site_access(site), f"{site} should start without optional access")
        result = env.sw.evaluate("""async url => {
          const originalGet = chrome.tabs.get;
          const originalSend = chrome.tabs.sendMessage;
          const originalInject = ensureContentScript;
          const calls = [];
          chrome.tabs.get = async id => ({ id, active: true, url });
          chrome.tabs.sendMessage = async () => { calls.push('message'); throw new Error('no receiver'); };
          ensureContentScript = async () => { calls.push('injection'); };
          try {
            return { result: await openCropInTab(2147480000), calls };
          } finally {
            chrome.tabs.get = originalGet;
            chrome.tabs.sendMessage = originalSend;
            ensureContentScript = originalInject;
          }
        }""", url)
        check(result == {"result": {"ok": False, "reason": "unsupported-page"}, "calls": []},
              f"temporary address access must not start Reframe on {site}: {result}")


@e2e
def popup_offers_current_site_access_even_when_the_hint_is_dismissed(env):
    for dismissed in (False, True):
        env.seed({"siteHintDismissed": dismissed})
        for site, brand, paths in (("youtube", "YouTube", ("/watch?v=jNQXAC9IVRw", "/@CanalA/live", "/")),
                                   ("kick", "Kick", ("/canala", "/"))):
            for path in paths:
                env.open_site(site, path, wait_for_script=False)
                env.pg.bring_to_front()
                tab_id = env.sw.evaluate("chrome.tabs.query({active: true, currentWindow: true}).then(([tab]) => tab.id)")
                page = env.popup({"id": tab_id, "url": env.pg.url})
                page.locator(".status[data-state=error]").wait_for()
                button = page.get_by_role("button", name=f"Allow {brand}", exact=True)
                check(button.is_visible(), f"{brand} access should be offered with dismissal={dismissed} on {path}")
                check(page.locator("#popup-title").inner_text() == "This site is not allowed yet",
                      "the popup should explain the missing access")
                check(not page.locator("#site-hint").is_visible(), "the access list should not repeat the current site")
                page.keyboard.press("Tab")
                check(button.evaluate("button => button === document.activeElement"),
                      "Tab should reach the primary access button")
                page.evaluate("chrome.permissions.request = async () => false")
                page.keyboard.press("Enter")
                page.get_by_text("Access not allowed", exact=True).wait_for()
                check(button.is_visible(), "refusing access should keep the retry button")
                check(button.evaluate("button => button === document.activeElement"),
                      "focus should stay on the access button after refusal")
                check(page.locator("#popup-description").inner_text()
                      == f"Without access to {brand}, Reframe cannot enlarge its videos.",
                      "the refusal should explain why access is needed")
                page.close()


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
def youtube_full_window_view_covers_the_site_header(env):
    store = profile_store(["One"])
    store["profiles"][0]["viewMode"] = "fullscreen"
    env.seed({YOUTUBE_KEY: store})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    env.open_crop()
    covered = """root => [[2, 2], [innerWidth / 2, 28], [innerWidth - 2, 2]].map(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return document.querySelector(root).contains(hit) ? "reframe" : hit?.id || hit?.tagName;
    })"""
    hits = env.js(covered, ROOT)
    check(hits == ["reframe"] * 3, f"the site header covered the full-window view: {hits}")
    menu = env.open_menu()
    menu.send("set-view-mode", {"viewMode": "player"})
    wait_until(lambda: env.js(f"document.querySelector('{ROOT}').parentElement !== document.documentElement"),
               "the enlarged view did not return to the player")
    check(env.js("document.elementFromPoint(innerWidth / 2, 28)?.id") == "masthead",
          "the site header should stay above the enlarged view in player mode")


EXIT_BUTTON = f"{ROOT} button[data-stream-crop-exit-full-window]"
EXIT_BUTTON_STATE = """selector => {
  const button = document.querySelector(selector);
  const box = button.getBoundingClientRect();
  const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return { opacity: getComputedStyle(button).opacity, display: getComputedStyle(button).display,
    top: box.top, right: innerWidth - box.right, label: button.getAttribute("aria-label"),
    onTop: button.contains(hit) };
}"""


def open_youtube_full_window(env):
    store = profile_store(["One"])
    store["profiles"][0]["viewMode"] = "fullscreen"
    env.seed({YOUTUBE_KEY: store})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    env.open_crop()
    env.pg.mouse.move(400, 300)
    env.pg.mouse.move(420, 320)
    wait_until(lambda: env.js(EXIT_BUTTON_STATE, EXIT_BUTTON)["opacity"] == "1",
               "moving the mouse did not show the back to player button")


@e2e
@with_site_access
def youtube_full_window_button_returns_to_the_player(env):
    open_youtube_full_window(env)
    button = env.js(EXIT_BUTTON_STATE, EXIT_BUTTON)
    check(button["onTop"] and button["top"] < 40 and button["right"] < 40,
          f"the back to player button should be visible at the top right of the window: {button}")
    check(button["label"] == "Back to player", f"unexpected button label: {button['label']}")
    env.pg.click(EXIT_BUTTON)
    wait_until(lambda: env.js(f"document.querySelector('{ROOT}').dataset.streamCropViewMode") == "player",
               "the back to player button did not return to the player")
    check(env.js(f"document.querySelector('{ROOT}').parentElement !== document.documentElement"),
          "the enlarged view should go back inside the player")
    check(env.js(EXIT_BUTTON_STATE, EXIT_BUTTON)["display"] == "none",
          "the back to player button should not exist in player mode")


@e2e
@with_site_access
def youtube_full_window_button_hides_when_idle_and_stays_with_focus(env):
    open_youtube_full_window(env)
    wait_until(lambda: env.js(EXIT_BUTTON_STATE, EXIT_BUTTON)["opacity"] == "0",
               "the back to player button did not hide with the mouse still", timeout=5)
    env.js(f"document.querySelector('{ROOT}').focus()")
    env.pg.keyboard.press("Tab")
    check(env.js(f"document.activeElement === document.querySelector('{EXIT_BUTTON}')"),
          "Tab should reach the back to player button while it is hidden")
    wait_until(lambda: env.js(EXIT_BUTTON_STATE, EXIT_BUTTON)["opacity"] == "1",
               "keyboard focus should keep the back to player button visible")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.js(f"document.querySelector('{ROOT}').dataset.streamCropViewMode") == "player",
               "Esc did not return to the player")
    env.pg.mouse.move(300, 200)
    env.pg.mouse.move(320, 220)
    check(env.js(EXIT_BUTTON_STATE, EXIT_BUTTON)["display"] == "none",
          "the back to player button should not exist in player mode")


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
    page.locator("#site-hint summary").click()
    buttons = page.evaluate("[...document.querySelectorAll('#site-access li:not([hidden]) button')]"
                            ".map(b => b.ariaLabel)")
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


@e2e
@with_site_access
def kick_captions_and_menus_stay_above_the_enlarged_view(env):
    env.seed({KICK_KEY: profile_store(["One"]), "__stream_crop_player_tip_seen": True})
    env.open_site("kick", "/CanalA")
    env.open_crop()
    env.pg.wait_for_selector(f'{CROP}[data-stream-crop-stream-visible="false"]', state="attached")
    env.js("window.__showKickOverlays()")
    for element_id in ("kick-caption", "kick-menu"):
        on_top = env.js("""id => {
          const element = document.getElementById(id);
          const box = element.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return hit?.id || hit?.tagName;
        }""", element_id)
        check(on_top == element_id, f"{element_id} was covered by {on_top!r}")


@e2e
@with_site_access
def kick_captions_follow_the_full_window_view(env):
    store = profile_store(["One"])
    store["profiles"][0]["viewMode"] = "fullscreen"
    env.seed({KICK_KEY: store, "__stream_crop_player_tip_seen": True})
    env.open_site("kick", "/CanalA")
    env.open_crop()
    env.js("window.__showKickOverlays()")
    mirror = env.pg.locator(f"{ROOT} [data-stream-crop-captions]")

    def caption_matches(text):
        wait_until(lambda: mirror.count() == 1 and mirror.is_visible() and mirror.inner_text() == text,
                   f"the full-window caption did not show {text!r}")
        check(mirror.get_attribute("aria-hidden") == "true", "the copy must not repeat screen reader output")
        check(mirror.evaluate("element => getComputedStyle(element).pointerEvents") == "none",
              "the copy must not capture clicks")
        check(mirror.evaluate("""element => {
          const box = element.getBoundingClientRect();
          element.style.pointerEvents = "auto";
          try {
            return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === element;
          } finally {
            element.style.pointerEvents = "";
          }
        }"""), "the full-window caption should be above the enlarged view")

    caption_matches("Legenda")
    env.js("document.getElementById('kick-caption').firstChild.data = 'Legenda atualizada'")
    caption_matches("Legenda atualizada")
    env.js("""() => {
      const previous = document.getElementById('kick-captions');
      const replacement = previous.cloneNode(true);
      replacement.querySelector('span').textContent = 'Legenda recriada';
      previous.replaceWith(replacement);
    }""")
    caption_matches("Legenda recriada")
    env.js("document.getElementById('kick-captions').hidden = true")
    wait_until(lambda: not mirror.is_visible(), "hiding the source should hide the copy")
    env.js("document.getElementById('kick-captions').hidden = false")
    caption_matches("Legenda recriada")
    env.click("[data-stream-crop-watch-stream]")
    wait_until(lambda: mirror.count() == 0, "showing the full video should remove the copy")
    env.pg.keyboard.press("Escape")
    caption_matches("Legenda recriada")
    menu = env.open_menu()
    menu.send("set-view-mode", {"viewMode": "player"})
    wait_until(lambda: mirror.count() == 0, "player mode should remove the caption copy")
    env.js("document.getElementById('kick-caption').firstChild.data = 'Legenda no player'")
    env.wait_frames()
    check(mirror.count() == 0, "caption updates in player mode must not recreate the copy")
    menu.send("set-view-mode", {"viewMode": "fullscreen"})
    caption_matches("Legenda no player")
    menu.send("close")
    wait_until(lambda: not env.exists(ROOT), "closing the crop should remove the copy")
    check(env.js("!document.querySelector('[data-stream-crop-captions]')"),
          "no caption copy should remain after closing the crop")


@e2e
@with_site_access
def kick_view_covers_every_pixel_of_a_fractional_video(env):
    env.seed({KICK_KEY: profile_store(["One"]), "__stream_crop_player_tip_seen": True})
    env.open_site("kick", "/CanalA")
    env.js("""() => {
      const player = document.getElementById("injected-channel-player");
      const video = document.getElementById("video-player");
      player.style.marginLeft = "0.4px";
      player.style.width = video.style.width = "960.5px";
      player.style.height = video.style.height = "540.3px";
    }""")
    env.open_crop()
    env.pg.wait_for_selector(f'{CROP}[data-stream-crop-stream-visible="false"]', state="attached")
    boxes = env.js("""selector => {
      const box = element => {
        const { left, top, right, bottom } = element.getBoundingClientRect();
        return [left, top, right, bottom];
      };
      return { view: box(document.querySelector(selector)), video: box(document.getElementById("video-player")),
        scale: devicePixelRatio };
    }""", CROP)
    view, video, scale = boxes["view"], boxes["video"], boxes["scale"]
    edges = [int(video[0] * scale) / scale, int(video[1] * scale) / scale,
             -int(-video[2] * scale) / scale, -int(-video[3] * scale) / scale]
    covered = (view[0] <= edges[0] + 0.02 and view[1] <= edges[1] + 0.02
               and view[2] >= edges[2] - 0.02 and view[3] >= edges[3] - 0.02)
    check(covered, f"the view left part of a video pixel uncovered: {boxes}")


@e2e
@with_site_access
def kick_theatre_mode_resizes_the_view_in_the_same_frame(env):
    env.seed({KICK_KEY: profile_store(["One"]), "__stream_crop_player_tip_seen": True})
    env.open_site("kick", "/CanalA")
    env.open_crop()
    env.pg.wait_for_selector(f'{CROP}[data-stream-crop-stream-visible="false"]', state="attached")
    boxes = env.js("""selector => new Promise(resolve => {
      const player = document.getElementById("injected-channel-player");
      const video = document.getElementById("video-player");
      const view = document.querySelector(selector);
      const box = element => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return [left, top, width, height].map(Math.round);
      };
      new ResizeObserver(([entry], observer) => {
        if (Math.round(entry.contentRect.width) !== 1200) return;
        observer.disconnect();
        resolve({ view: box(view), video: box(video) });
      }).observe(video);
      requestAnimationFrame(() => {
        player.style.width = video.style.width = "1200px";
        player.style.height = video.style.height = "675px";
      });
    })""", CROP)
    check(boxes["view"] == boxes["video"], f"the enlarged view lagged behind the theatre resize: {boxes}")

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
    page.locator("#site-hint summary").click()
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
def popup_updates_open_links_and_disclosure_as_permissions_change(env):
    env.set_site_access("kick", False)
    page = env.popup({"id": UNKNOWN_TAB_ID, "url": "https://example.com/"})
    summary = page.locator("#site-hint summary")
    summary.wait_for()
    check(summary.inner_text() == "Allow more sites (1)", "the disclosure should count only Kick")
    check(page.locator("#open-sites a:visible").evaluate_all("links => links.map(link => link.ariaLabel)")
          == ["Open Twitch", "Open YouTube"],
          "the popup should only link to the available sites")
    summary.click()
    check(page.locator("#site-access button:visible").get_attribute("aria-label") == "Allow Kick",
          "the expanded list should only offer Kick")
    page.locator("#site-access button:visible").focus()
    env.set_site_access("kick", True)
    page.locator("#site-hint").wait_for(state="hidden")
    check(page.locator("#open-sites a:visible").evaluate_all("links => links.map(link => link.ariaLabel)")
          == ["Open Twitch", "Open YouTube", "Open Kick"],
          "the popup should link to all three sites once Kick is allowed")
    check(page.locator("#open-sites a").first.evaluate("link => link === document.activeElement"),
          "focus should return to the available links when the disclosure disappears")
