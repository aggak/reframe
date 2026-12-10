from harness import CROP, EDITOR, ROOT, check, e2e, profile_store, wait_until, with_site_access

BUTTON = "#reframe-player-button"
PLAYER_BUTTON = "[data-stream-crop-player-button]"
PLACE = """() => { const own = document.querySelectorAll('#reframe-player-button');
  if (own.length !== 1) return own.length ? 'duplicated' : null;
  const element = own[0];
  const button = element.matches('button') ? element : element.querySelector('button');
  return { bar: element.parentElement.className, next: element.nextElementSibling?.outerHTML.slice(0, 80) ?? null,
    label: button.getAttribute('aria-label'), title: button.title, classes: button.className,
    depth: element.querySelectorAll('*').length }; }"""


def place(env):
    return env.js(PLACE)


def wait_button(env, message="the player button did not appear"):
    return wait_until(lambda: place(env), message)


def click_button(env):
    env.pg.click(f"{BUTTON} button, button{BUTTON}", timeout=5000)


def pressed(env):
    return env.js(f"document.querySelector('{PLAYER_BUTTON}')?.getAttribute('aria-pressed') ?? null")


def wait_pressed(env, value, message):
    wait_until(lambda: pressed(env) == value, message)


def check_button_focused(env):
    check(env.js(f"document.activeElement?.matches('{PLAYER_BUTTON}') === true"),
          f"the player button lost focus: {env.active_element()}")


def check_native_control_over_crop(env, selector):
    control = env.pg.locator(selector).first
    check(control.is_visible(), f"native control hidden by the crop: {selector}")
    control.click(trial=True, timeout=2500)


@e2e
def player_button_changes_zoom_state(env):
    env.open_twitch()
    wait_button(env)
    button = env.pg.locator(PLAYER_BUTTON)
    path = button.locator("svg path")
    zoom_in = path.get_attribute("d")
    check(zoom_in and button.get_attribute("aria-pressed") == "false", "expected the initial zoom-in icon")

    for zoomed, label in ((True, "Show full stream"), (False, "Show zoomed region")):
        env.in_content_script(f"""() => StreamCropPlayerButton.setZoomedRegionVisible(
          document.querySelector('{PLAYER_BUTTON}'), {str(zoomed).lower()})""")
        check(button.get_attribute("aria-pressed") == str(zoomed).lower(), "unexpected pressed state")
        check(button.get_attribute("aria-label") == button.get_attribute("title") == label,
              "unexpected action label or tooltip")
        changed_path = path.get_attribute("d")
        check(changed_path and (changed_path != zoom_in) == zoomed, "unexpected zoom icon")


@e2e
def twitch_player_button_opens_reframe(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    found = wait_button(env)
    check(found["bar"] == "player-controls__right-control-group", f"wrong bar: {found}")
    check('data-a-target="player-settings-button"' in env.js(
        f"document.querySelector('{BUTTON}').nextElementSibling.innerHTML"), f"not before the settings button: {found}")
    check(found["label"] == "Show zoomed region" and found["title"] == "Show zoomed region", f"wrong label: {found}")
    check(found["classes"] == "tw-button", f"the button should copy the neighbor classes: {found}")
    check(env.js(f"document.querySelector('{BUTTON}').className") == "tw-slot", "the wrapper should copy the neighbor")
    click_button(env)
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    check_native_control_over_crop(env, '[data-a-target="player-settings-button"]')
    wait_until(lambda: pressed(env) == "true", "the button left the bar or the zoomed state while Reframe was open")
    env.close_crop()
    wait_until(lambda: pressed(env) == "false", "the button did not return to the closed state after closing Reframe")


@e2e
def twitch_player_button_survives_rebuilt_controls(env):
    env.open_twitch()
    wait_button(env)
    for _ in range(3):
        env.js("window.__buildControls()")
        env.pg.wait_for_timeout(50)
    found = wait_button(env, "the button did not return after the controls were rebuilt")
    check(found != "duplicated", "the button was duplicated")
    env.js("window.__goto('/videos/123', true)")
    found = wait_button(env, "the button did not return on the VOD")
    check(found != "duplicated", "the button was duplicated after navigating")
    env.js("window.__goto('/directory', false)")
    wait_until(lambda: not env.exists(BUTTON), "the button stayed outside a stream page")


@e2e
@with_site_access
def youtube_player_button_sits_before_settings(env):
    env.seed({"__stream_crop_profile:youtube/@canala": profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    found = wait_button(env)
    check(found["bar"] == "ytp-right-controls-left", f"wrong bar: {found}")
    check("ytp-settings-button" in found["next"], f"not before the settings button: {found}")
    check(found["classes"] == "ytp-button", f"the button should only use ytp-button: {found}")
    env.js("window.__buildControls()")
    wait_until(lambda: place(env) and place(env) != "duplicated", "the button did not return on YouTube")
    click_button(env)
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    check_native_control_over_crop(env, ".ytp-settings-button")


@e2e
@with_site_access
def kick_player_button_uses_the_fallback_anchor(env):
    env.seed({"__stream_crop_profile:kick/canala": profile_store(["One"])})
    env.open_site("kick", "/canala")
    found = wait_button(env)
    check('data-testid="video-player-clip"' in found["next"], f"not before the clip button: {found}")
    env.js("window.__buildControls(false)")
    found = wait_until(lambda: (place(env) or {}).get("next") if place(env) != "duplicated" else None,
                       "the button did not return without the clip button")
    check('data-testid="video-player-pip"' in found, f"not before the pip button: {found}")
    env.js("window.__buildControls(false, false)")
    found = wait_until(lambda: (place(env) or {}) if 'video-player-theatre-mode' in str(place(env)) else None,
                       "the button did not return without the clip and pip buttons")
    check(found["next"].startswith('<button class="kick-btn" data-testid="video-player-theatre-mode"'),
          f"not before the theatre button: {found}")
    check(found["bar"] == "kick-wrap" and found["classes"] == "kick-btn",
          f"the theatre fallback should anchor on the button, not its wrapper: {found}")
    click_button(env)
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    check_native_control_over_crop(env, 'button[data-testid="video-player-theatre-mode"]')
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "expected one overlay")


@e2e
def player_button_toggles_the_open_crop(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    click_button(env)
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    wait_pressed(env, "true", "the button did not show the zoomed state")
    found = place(env)
    check(found["label"] == found["title"] == "Show full stream", f"wrong label with the region shown: {found}")

    env.pg.locator(PLAYER_BUTTON).focus()
    env.pg.keyboard.press("Enter")
    wait_until(lambda: env.stream_visible() == "true", "the button did not show the full stream")
    wait_pressed(env, "false", "the button did not switch to the full stream state")
    check(place(env)["label"] == "Show zoomed region", f"wrong label with the stream shown: {place(env)}")
    check_button_focused(env)
    check(env.exists(BUTTON), "the button left the bar while the full stream was shown")

    click_button(env)
    wait_until(lambda: env.stream_visible() == "false", "the button did not return to the zoomed region")
    wait_pressed(env, "true", "the button did not switch back to the zoomed state")
    check_button_focused(env)
    env.wait_drawing()
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "expected one overlay")


@e2e
def player_button_follows_other_view_changes(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    wait_button(env)
    wait_pressed(env, "true", "the button did not show the zoomed state after opening from the popup")
    env.pg.wait_for_timeout(400)
    check(tip_place(env) is None, "the first-use tip appeared over the open crop")

    env.click("[data-stream-crop-watch-stream]")
    wait_until(lambda: env.stream_visible() == "true", "clicking the image did not show the full stream")
    wait_pressed(env, "false", "the button did not follow the click on the image")
    env.pg.keyboard.press("Escape")
    wait_until(lambda: env.stream_visible() == "false", "Escape did not return to the zoomed region")
    wait_pressed(env, "true", "the button did not follow the Escape key")

    click_button(env)
    wait_pressed(env, "false", "the button did not show the full stream")
    menu = env.open_menu(expect="home")
    menu.page.get_by_role("button", name="Return to crop", exact=True).click()
    wait_until(lambda: env.stream_visible() == "false", "the popup did not return to the zoomed region")
    wait_pressed(env, "true", "the button did not follow the popup")
    menu.page.close()


@e2e
def player_button_hides_when_the_crop_cannot_toggle(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    wait_button(env)

    env.js("window.__showAd()")
    wait_until(lambda: env.stream_visible() == "true", "the ad did not show the full stream")
    wait_until(lambda: not env.exists(BUTTON), "the button stayed during the ad break")
    env.js("window.__hideAd()")
    wait_until(lambda: env.stream_visible() == "false", "the crop did not come back after the ad")
    wait_pressed(env, "true", "the button did not come back after the ad")

    env.js("window.savedVideo = document.querySelector('#v'); savedVideo.remove()")
    env.pg.locator(f'{ROOT}[data-stream-crop-suspended-state="true"]').wait_for(state="attached")
    wait_until(lambda: not env.exists(BUTTON), "the button stayed while the crop was suspended")
    env.js("document.querySelector('#player').prepend(savedVideo); savedVideo.play()")
    wait_pressed(env, "true", "the button did not come back after the video returned")

    env.open_frame_editor()
    wait_until(lambda: not env.exists(BUTTON), "the button stayed in the frame editor")


@e2e
def player_button_returns_focus_to_the_full_window_crop(env):
    store = profile_store(["One"])
    store["profiles"][0]["viewMode"] = "fullscreen"
    env.seed({"__stream_crop_profile:canala": store})
    env.open_twitch()
    env.open_crop()
    wait_button(env)
    wait_pressed(env, "true", "the button did not show the zoomed state")

    env.pg.locator(PLAYER_BUTTON).focus()
    env.pg.keyboard.press("Enter")
    wait_until(lambda: env.stream_visible() == "true", "the button did not show the full stream")
    wait_pressed(env, "false", "the button did not switch to the full stream state")
    check_button_focused(env)

    env.pg.keyboard.press("Enter")
    wait_until(lambda: env.stream_visible() == "false", "the button did not return to the zoomed region")
    check(env.menu_state()["viewMode"] == "fullscreen", "returning from the button left the entire window")
    check(env.js(f"document.querySelector('{ROOT}').contains(document.activeElement)"),
          f"focus stayed behind the full window crop: {env.active_element()}")


@e2e
def player_button_hides_during_an_ad_over_the_full_stream(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    env.open_crop()
    wait_button(env)
    click_button(env)
    wait_until(lambda: env.stream_visible() == "true", "the button did not show the full stream")
    wait_pressed(env, "false", "the button did not switch to the full stream state")

    env.js("window.__showAd()")
    wait_until(lambda: env.menu_state().get("adBreak") is True, "the ad break was not detected")
    wait_until(lambda: not env.exists(BUTTON), "the button stayed during the ad break")
    check(env.stream_visible() == "true", "the ad break hid the full stream")

    env.js("window.__hideAd()")
    wait_until(lambda: env.menu_state().get("adBreak") is False, "the ad break did not end")
    wait_button(env, "the button did not come back after the ad")
    wait_pressed(env, "false", "the button did not keep the full stream state after the ad")
    env.pg.wait_for_timeout(300)
    check(env.stream_visible() == "true", "the end of the ad changed the view chosen with the button")
    check(env.menu_state()["manualStream"] is True, "the full stream stopped being the user's choice")


TIP = "[data-stream-crop-player-tip]"
TIP_SEEN = "__stream_crop_player_tip_seen"
TIP_PLACE = """() => { const tip = document.querySelector('[data-stream-crop-player-tip]');
  if (!tip || tip.hidden) return null;
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
  return { text: tip.querySelector('[data-stream-crop-player-tip-message]').textContent, role: tip.getAttribute('role'), tip: box(tip),
    button: box(document.querySelector('#reframe-player-button')),
    settings: box(document.querySelector('[data-a-target="player-settings-button"]')),
    fullscreen: box(document.querySelector('[data-a-target="player-fullscreen-button"]')) }; }"""


def tip_place(env):
    return env.js(TIP_PLACE)


def tip_seen(env):
    return env.sw.evaluate(f"chrome.storage.local.get('{TIP_SEEN}')").get(TIP_SEEN)


def overlaps(first, second):
    return not (first["right"] <= second["left"] or second["right"] <= first["left"]
                or first["bottom"] <= second["top"] or second["bottom"] <= first["top"])


@e2e
def player_tip_shows_once_above_the_button(env):
    env.open_twitch()
    found = wait_until(lambda: tip_place(env), "the tip did not appear on the first video")
    check(found["text"] == "Open Reframe here to enlarge part of the video", f"wrong tip text: {found}")
    check(found["role"] == "status", f"the tip should be announced: {found}")
    check(found["tip"]["bottom"] <= found["button"]["top"], f"the tip should sit above the button: {found}")
    check(found["tip"]["left"] <= (found["button"]["left"] + found["button"]["right"]) / 2 <= found["tip"]["right"],
          f"the tip should point at the button: {found}")
    for control in ("settings", "fullscreen", "button"):
        check(not overlaps(found["tip"], found[control]), f"the tip covers the {control} control: {found}")
    check(tip_seen(env) is None, "the tip was marked as seen before it was dismissed")
    env.pg.click(f"{TIP} [data-stream-crop-player-tip-close]", timeout=5000)
    wait_until(lambda: not env.exists(TIP), "the tip stayed after closing it")
    wait_until(lambda: tip_seen(env) is True, "closing the tip did not mark it as seen")
    env.open_twitch("/canalb")
    wait_button(env)
    env.pg.wait_for_timeout(800)
    check(not env.exists(TIP), "the tip came back after it was seen")


@e2e
def player_tip_follows_the_player_controls(env):
    env.open_twitch()
    wait_until(lambda: tip_place(env), "the tip did not appear")
    env.js("window.__hideControls(true)")
    wait_until(lambda: env.exists(TIP) and not tip_place(env), "the tip stayed with the controls hidden")
    env.js("window.__hideControls(false)")
    wait_until(lambda: tip_place(env), "the tip did not come back with the controls")
    env.js("window.__buildControls()")
    found = wait_until(lambda: tip_place(env), "the tip was lost when the controls were rebuilt")
    check(found["tip"]["bottom"] <= found["button"]["top"], f"the tip did not follow the new button: {found}")
    env.pg.mouse.click(200, 200)
    wait_until(lambda: not env.exists(TIP), "the tip stayed after a click on the video")
    check(tip_seen(env) is None, "a click elsewhere should not mark the tip as seen")
    click_button(env)
    wait_until(lambda: tip_seen(env) is True, "clicking the button after hiding the tip did not mark it as seen")


@e2e
def player_button_without_profile_opens_the_editor(env):
    env.open_twitch()
    wait_until(lambda: tip_place(env), "the tip did not appear")
    click_button(env)
    env.pg.wait_for_selector(EDITOR, timeout=5000)
    wait_until(lambda: not env.exists(TIP), "the tip stayed after clicking the button")
    wait_until(lambda: tip_seen(env) is True, "clicking the button did not mark the tip as seen")
    check(env.toast() is None, f"unexpected toast: {env.toast()}")
    check(env.stored() is None, "opening the editor should not save a profile")
