from harness import ROOT, Menu, check, e2e, profile_store, wait_until, with_site_access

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
    check(state["title"] == "Open a stream or video", f"unexpected title {state['title']!r}")
    check(state["actions"] == ["open-sites"], f"unexpected actions {state['actions']}")
    href = page.evaluate("document.querySelector('#open-sites a').href")
    check(href == "https://www.twitch.tv/directory", f"unexpected link {href!r}")
    check(state["description"] == "", "the outside-site popup should show only the title and actions")
    summary = page.locator("#site-hint summary")
    check(summary.inner_text() == "Allow more sites (2)", "the summary should count the missing sites")
    check(not page.locator("#site-access button").first.is_visible(), "site access should start collapsed")
    page.keyboard.press("Tab")
    check(page.get_by_role("link", name="Open Twitch").evaluate("link => link === document.activeElement"),
          "the first Tab should focus the Twitch link")
    page.keyboard.press("Tab")
    check(summary.evaluate("toggle => toggle === document.activeElement"), "Tab should reach the disclosure")
    page.keyboard.press("Enter")
    check(page.locator("#site-access button").first.is_visible(), "Enter should expand the site access list")
    page.keyboard.press("Tab")
    check(page.locator("#site-access button").first.evaluate("button => button === document.activeElement"),
          "Tab should enter the expanded list")


@e2e
@with_site_access
def popup_dismissal_is_shared_with_live_and_settings_can_still_grant_access(env):
    for site in ("youtube", "kick"):
        env.set_site_access(site, False)
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    live = env.open_menu().page
    live.locator("#site-hint summary").wait_for()
    outside = env.popup({"id": UNKNOWN_TAB_ID, "url": "https://example.com/"})
    wait_error(outside)
    outside.locator("#site-hint summary").click()
    outside.locator("#dismiss-site-hint").click()
    outside.locator("#site-hint").wait_for(state="hidden")
    live.locator("#site-hint").wait_for(state="hidden")
    check(outside.get_by_role("link", name="Open Twitch").evaluate("link => link === document.activeElement"),
          "focus should go to the remaining site link when the invitation disappears")
    outside.reload()
    wait_error(outside)
    check(not outside.locator("#site-hint").is_visible(), "dismissal should persist when the popup reopens")
    check(env.sw.evaluate("chrome.storage.local.get('siteHintDismissed')") == {"siteHintDismissed": True},
          "dismissal should be saved locally")

    options = env.watch(env.ctx.new_page())
    options.goto(f"chrome-extension://{env.extension_id}/src/options/options.html")
    options.evaluate("""() => {
      window.__requests = [];
      chrome.permissions.request = request => new Promise(resolve => {
        window.__requests.push(request);
        window.__grant = resolve;
      });
    }""")
    options.get_by_role("button", name="Allow YouTube").click()
    check(options.evaluate("window.__requests") == [
        {"origins": ["https://www.youtube.com/*"]}
    ], "the options page should request access for the chosen site")
    env.set_site_access("youtube", True)
    wait_until(lambda: env.has_site_access("youtube"), "YouTube was not allowed")
    options.evaluate("window.__grant(true)")
    options.get_by_role("button", name="Allow YouTube").wait_for(state="hidden")
    check(options.get_by_role("button", name="Allow Kick").is_visible(), "Kick should still be available in settings")
    outside.get_by_role("link", name="Open YouTube").wait_for()
    check(not outside.locator("#site-hint").is_visible(), "granting a site should preserve dismissal")



@e2e
def popup_outside_channel_explains_where_it_works(env):
    for path in ("/directory", "/login", "/popout/gaules/chat", "/gaules/about", "/gaules/clip/abc",
                 "/videos", "/videos/abc"):
        page = env.popup({"id": UNKNOWN_TAB_ID, "url": f"https://www.twitch.tv{path}"})
        state = wait_error(page)
        check(state["title"] == "Open a channel or video", f"unexpected title {state['title']!r} for {path}")
        check(state["actions"] == [], f"there should be no actions for {path}, got {state['actions']}")
        page.close()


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
    wait_until(lambda: popup_state(menu.page)["description"] == "Waiting for the video to load…",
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
def popup_returns_to_crop_only_from_manually_opened_stream(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.pg.get_by_role("button", name="Watch the full stream", exact=True).click()
    menu = env.open_menu(expect="home")
    return_button = menu.page.get_by_role("button", name="Return to crop", exact=True)
    return_button.wait_for(state="visible")
    check(env.stream_visible() == "true", "opening the popup already restored the crop")
    return_button.click()
    wait_until(lambda: env.stream_visible() == "false", "the popup did not return to the crop")
    env.wait_drawing()
    return_button.wait_for(state="hidden")
    menu.page.locator(menu.control("edit-frame") + ":focus").wait_for()
    menu.page.close()

    env.js("window.__showAd()")
    wait_until(lambda: env.stream_visible() == "true", "the ad did not show the full stream")
    menu = env.open_menu(expect="home")
    check(menu.hidden("return-to-crop"), "the popup offered to return to the crop during an ad")
    check(env.stream_visible() == "true", "opening the popup interrupted the ad")


@e2e
def popup_waits_while_the_video_reconnects(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    env.pg.get_by_role("button", name="Watch the full stream", exact=True).click()
    menu = env.open_menu(expect="home")
    notice = "!document.querySelector('#popup-menu .menu-notice').hidden"
    check(not menu.js(notice), "the reconnect notice should start hidden")
    env.js("document.getElementById('v').remove(); document.body.appendChild(document.createElement('i'))")
    wait_until(lambda: menu.js(notice), "the popup did not explain that the video is reconnecting")
    check(menu.hidden("return-to-crop"), "the popup offered to return to a suspended crop")
    check(env.return_hint() is None, "the Escape hint stayed visible during suspension")
    disabled = menu.js("""() => ['play-pause', 'edit-frame', 'profiles-link', 'display-link']
      .filter(hook => !document.querySelector(`#popup-menu [data-menu="${hook}"]`).disabled)""")
    check(disabled == [], f"these controls stayed available without a video: {disabled}")
    menu.click("close-view")
    wait_until(lambda: not env.exists(ROOT), "Reframe did not close while waiting for the video")
    menu.wait_closed()


@e2e
def extension_action_opens_the_native_popup_on_the_active_stream(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    check(env.popup_contexts() == 0 and not env.exists(ROOT), "Reframe should start closed")
    env.sw_tab_call("chrome.action.openPopup({ windowId: tab.windowId })")
    popup_url = f"chrome-extension://{env.extension_id}/src/popup/popup.html"
    wait_until(lambda: env.sw.evaluate("""async url => {
        const contexts = await chrome.runtime.getContexts({ contextTypes: ['POPUP'], documentUrls: [url] });
        return contexts.length === 1;
    }""", popup_url), "the extension action did not open Reframe's native popup")
    wait_until(lambda: env.stream_visible() == "false", "the native popup did not start the saved crop")
    env.wait_drawing()


@e2e
def options_page_deletes_all_saved_data(env):
    env.seed({
        "__stream_crop_profile:canala": profile_store(["One"]),
        "__twitch_facecam_old_setting": True,
        "siteHintDismissed": True,
        "unrelated_key": 1
    })
    page = env.watch(env.ctx.new_page())
    page.goto(f"chrome-extension://{env.extension_id}/src/options/options.html")
    wait_until(lambda: page.evaluate("document.querySelector('#data-summary').textContent") == "Profiles for 1 channel",
               "options page did not load saved data")
    delete_button = page.evaluate("""() => {
      const button = document.querySelector('#delete-all');
      const label = button.querySelector('[data-stream-crop-button-label]');
      return {
        iconOnly: button.hasAttribute('data-stream-crop-icon-only'),
        labelHidden: label.hidden,
        labelText: label.textContent
      };
    }""")
    check(delete_button == {"iconOnly": False, "labelHidden": False, "labelText": "Delete all data"},
          f"delete all button should show its label next to the trash icon, got {delete_button}")
    page.click("#delete-all")
    wait_until(lambda: page.evaluate("!document.querySelector('#confirm').hidden"),
               "delete confirmation did not appear")
    page.click("#accept-delete")
    wait_until(lambda: page.evaluate("document.querySelector('#data-summary').textContent") == "Extension data deleted",
               "options page did not confirm deletion")
    remaining = env.sw.evaluate("chrome.storage.local.get(null)")
    check(remaining == {"unrelated_key": 1}, f"unexpected remaining storage {remaining}")


@e2e
def options_page_reuses_shared_trash_icon(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    page = env.watch(env.ctx.new_page())
    page.goto(f"chrome-extension://{env.extension_id}/src/options/options.html")
    check(page.evaluate("""async () => {
        const html = await (await fetch(location.href)).text();
        const source = new DOMParser().parseFromString(html, 'text/html');
        return !source.querySelector('#delete-all svg');
    }"""), "the delete button should not contain a static SVG in options.html")
    button = page.get_by_role("button", name="Delete all data", exact=True)
    button.wait_for(state="visible")
    result = button.evaluate("""button => {
        const icon = button.querySelector('svg');
        const expected = globalThis.StreamCropUI.createIcon('trash');
        const style = getComputedStyle(icon);
        const label = button.querySelector('[data-stream-crop-button-label]');
        const sizeProbe = document.createElement('span');
        sizeProbe.style.width = 'var(--sc-icon-size)';
        button.appendChild(sizeProbe);
        const expectedSize = getComputedStyle(sizeProbe).width;
        sizeProbe.remove();
        return {
            shared: icon.isEqualNode(expected),
            count: button.querySelectorAll('svg').length,
            decorative: icon.getAttribute('aria-hidden') === 'true' && icon.getAttribute('focusable') === 'false',
            labelVisible: !label.hidden && label.getClientRects().length > 0,
            size: style.width === expectedSize
                && style.width === style.height,
            stroke: style.strokeWidth === getComputedStyle(button).getPropertyValue('--sc-icon-stroke').trim() + 'px'
                && style.fill === 'none' && style.stroke === style.color
        };
    }""")
    check(result == {"shared": True, "count": 1, "decorative": True, "labelVisible": True, "size": True, "stroke": True},
          f"options should reuse the shared trash icon with its existing appearance and accessible label: {result}")
