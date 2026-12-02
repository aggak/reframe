import time

from harness import CROP, ROOT, Menu, check, e2e, profile_store, wait_until

UNKNOWN_TAB_ID = 2147480000


def popup_state(page):
    return page.evaluate("""() => ({
      state: document.querySelector('.status').dataset.state,
      title: document.querySelector('#popup-title').textContent,
      description: document.querySelector('#popup-description').textContent,
      actions: document.querySelector('#popup-actions').hidden ? [] :
        [...document.querySelectorAll('#popup-actions > *')].filter(e => !e.hidden).map(e => e.id)
    })""")


def wait_error(page):
    return wait_until(lambda: (s := popup_state(page))["state"] == "error" and s, "the popup did not show an error")


@e2e
def popup_outside_twitch_offers_to_open_twitch(env):
    page = env.popup({"id": UNKNOWN_TAB_ID, "url": "https://example.com/"})
    state = wait_error(page)
    check(state["title"] == "Open a Twitch stream", f"unexpected title {state['title']!r}")
    check(state["actions"] == ["open-twitch"], f"unexpected actions {state['actions']}")


@e2e
def popup_outside_channel_explains_live_only(env):
    page = env.popup({"id": UNKNOWN_TAB_ID, "url": "https://www.twitch.tv/directory"})
    state = wait_error(page)
    check(state["title"] == "Open a live channel", f"unexpected title {state['title']!r}")
    check(state["actions"] == [], f"there should be no actions, got {state['actions']}")


@e2e
def popup_unavailable_channel_retries_and_opens(env):
    twitch = env.open_twitch()
    tab = env.sw.evaluate("chrome.tabs.query({url: 'https://www.twitch.tv/*'}).then(([t]) => ({id: t.id, url: t.url}))")
    page = env.popup(tab)
    state = wait_error(page)
    check(state["title"] == "Could not start on this tab", f"unexpected title {state['title']!r}")
    check(state["actions"] == ["reload-page", "retry-open"], f"unexpected actions {state['actions']}")
    twitch.bring_to_front()
    wait_until(lambda: env.sw.evaluate(f"chrome.tabs.get({tab['id']}).then(t => t.active)"),
               "the Twitch tab did not become active")
    page.evaluate("document.querySelector('#retry-open').click()")
    Menu(page).wait_view("empty", "Try again did not reach the menu")
    check(page.evaluate("document.querySelector('#popup-actions').hidden"), "the error actions stayed with the menu")


@e2e
def popup_waits_for_the_video_and_explains_when_it_never_comes(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.js("document.getElementById('v').remove()")
    menu = env.open_menu(expect="loading")
    wait_until(lambda: popup_state(menu.page)["description"] == "Waiting for the Twitch video to load…",
               "the popup did not say it was waiting for the video")
    state = wait_until(lambda: (s := popup_state(menu.page))["state"] == "error" and s,
                       "the popup kept waiting for a video that never came", timeout=16)
    check(state["title"] == "Could not find the video", f"unexpected title {state['title']!r}")
    check(state["actions"] == ["retry-open"], f"unexpected actions {state['actions']}")
    env.js("""() => { const video = document.createElement('video'); video.id = 'v'; video.autoplay = true;
      video.muted = true; video.style.cssText = 'width:100%;height:100%'; video.srcObject = makeStream();
      document.getElementById('player').prepend(video); }""")
    env.pg.wait_for_function("document.getElementById('v').videoWidth > 0")
    menu.page.click("#retry-open")
    menu.wait_view("home", "Try again did not open the menu once the video was back")
    env.wait_drawing()


@e2e
def popup_controls_the_stream(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    video = "document.getElementById('v')"
    label = lambda hook: menu.js("s => document.querySelector(s).getAttribute('aria-label')", menu.control(hook))
    volume = "document.querySelector('#popup-menu .menu-volume output').textContent"
    check(label("play-pause") == "Pause stream", f"unexpected playback label {label('play-pause')!r}")
    menu.click("play-pause")
    wait_until(lambda: env.js(f"{video}.paused"), "the popup did not pause the stream")
    wait_until(lambda: label("play-pause") == "Play stream", "the playback button did not follow the stream")
    menu.click("play-pause")
    wait_until(lambda: not env.js(f"{video}.paused"), "the popup did not resume the stream")
    check(menu.js(volume) == "100% · muted", f"unexpected volume text {menu.js(volume)!r}")
    menu.click("mute")
    wait_until(lambda: not env.js(f"{video}.muted"), "the popup did not unmute the stream")
    wait_until(lambda: label("mute") == "Mute stream" and menu.js(volume) == "100%",
               "the mute button did not follow the stream")
    menu.js("""s => { const input = document.querySelector(s); input.value = '0.4';
      input.dispatchEvent(new Event('input', { bubbles: true })); }""", menu.control("volume"))
    wait_until(lambda: abs(env.js(f"{video}.volume") - 0.4) < 0.001, "the popup did not change the volume")
    wait_until(lambda: menu.js(volume) == "40%", "the volume text did not follow the stream")


@e2e
def popup_waits_while_the_video_reconnects(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    notice = "!document.querySelector('#popup-menu .menu-notice').hidden"
    check(not menu.js(notice), "the reconnect notice should start hidden")
    env.js("document.getElementById('v').remove(); document.body.appendChild(document.createElement('i'))")
    wait_until(lambda: menu.js(notice), "the popup did not explain that the video is reconnecting")
    disabled = menu.js("""() => ['play-pause', 'edit-frame', 'profiles-link', 'display-link']
      .filter(hook => !document.querySelector(`#popup-menu [data-menu="${hook}"]`).disabled)""")
    check(disabled == [], f"these controls stayed available without a video: {disabled}")
    menu.click("close-view")
    wait_until(lambda: not env.exists(ROOT), "Reframe did not close while waiting for the video")
    menu.wait_closed()


@e2e
def menu_button_over_the_video_opens_and_closes_the_real_popup(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    check(env.popup_contexts() == 0 and env.menu_toggle_expanded() == "false", "no popup should be open yet")
    env.pg.mouse.move(400, 300)
    env.pg.click(CROP)
    wait_until(lambda: env.popup_contexts() == 1, "the Menu button did not open the extension popup")
    wait_until(lambda: env.menu_toggle_expanded() == "true", "the popup did not connect to the tab under it")
    check(env.toast() is None, f"unexpected notice {env.toast()!r}")
    env.pg.click(CROP)
    wait_until(lambda: env.popup_contexts() == 0, "the Menu button did not close the popup")
    wait_until(lambda: env.menu_toggle_expanded() == "false", "the Menu button kept showing an open popup")
    check(env.exists(CROP), "closing the popup should keep the enlarged view")


@e2e
def press_that_dismisses_the_popup_does_not_reopen_it(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    wait_until(lambda: env.menu_toggle_expanded() == "true", "the Menu button did not follow the open popup")
    env.js("""selector => { const button = document.querySelector(selector);
      window.__pressed = new Promise((resolve) => new MutationObserver(() => {
        if (button.getAttribute('aria-expanded') !== 'false') return;
        button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
        resolve(true);
      }).observe(button, { attributes: true, attributeFilter: ['aria-expanded'] })); }""", CROP)
    menu.page.close()
    check(env.js("window.__pressed"), "the Menu button was not pressed as the popup closed")
    time.sleep(0.6)
    check(env.popup_contexts() == 0, "the press that dismissed the popup opened it again")
    check(env.menu_toggle_expanded() == "false" and env.toast() is None,
          f"unexpected state after dismissing the popup: {env.toast()!r}")
    env.pg.mouse.move(400, 300)
    env.pg.click(CROP)
    wait_until(lambda: env.popup_contexts() == 1, "a later press on the Menu button did not open the popup")


@e2e
def menu_button_explains_when_the_popup_cannot_open(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.sw.evaluate("() => { chrome.action.openPopup = () => Promise.reject(new Error('blocked')); }")
    env.pg.mouse.move(400, 300)
    env.pg.click(CROP)
    wait_until(lambda: env.toast() == "Click the Reframe icon in the Chrome toolbar to open the menu.",
               "the page did not explain how to open the menu")
    check(env.menu_toggle_expanded() == "false", "the Menu button should not look open")


@e2e
def options_page_deletes_all_saved_data(env):
    env.seed({
        "__stream_crop_profile:canala": profile_store(["One"]),
        "__stream_crop_view_hint_seen": True,
        "unrelated_key": 1
    })
    page = env.watch(env.ctx.new_page())
    page.goto(f"chrome-extension://{env.extension_id}/src/options/options.html")
    wait_until(lambda: page.evaluate("document.querySelector('#data-summary').textContent") == "Profiles for 1 channel",
               "options page did not load saved data")
    page.click("#delete-all")
    wait_until(lambda: page.evaluate("!document.querySelector('#confirm').hidden"),
               "delete confirmation did not appear")
    page.click("#accept-delete")
    wait_until(lambda: page.evaluate("document.querySelector('#data-summary').textContent") == "Extension data deleted",
               "options page did not confirm deletion")
    remaining = env.sw.evaluate("chrome.storage.local.get(null)")
    check(remaining == {"unrelated_key": 1}, f"unexpected remaining storage {remaining}")
