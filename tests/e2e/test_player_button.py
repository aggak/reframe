from harness import CROP, EDITOR, ROOT, check, e2e, profile_store, wait_until, with_site_access

BUTTON = "#reframe-player-button"
PLAYER_BUTTON = "[data-stream-crop-player-button]"
PLACE = """() => { const own = document.querySelectorAll('#reframe-player-button');
  if (own.length !== 1) return own.length ? 'duplicated' : null;
  const element = own[0];
  const button = element.matches('button') ? element : element.querySelector('button');
  return { bar: element.parentElement.className, next: element.nextElementSibling?.outerHTML.slice(0, 80) ?? null,
    label: button.getAttribute('aria-label'), title: button.title, pressed: button.getAttribute('aria-pressed'),
    icon: button.querySelector('svg path')?.getAttribute('d') ?? null, classes: button.className,
    depth: element.querySelectorAll('*').length }; }"""


def place(env):
    return env.js(PLACE)


def wait_button(env, message="the player button did not appear"):
    return wait_until(lambda: place(env), message)


def click_button(env):
    env.pg.click(f"{BUTTON} button, button{BUTTON}", timeout=5000)


def wait_popup_open(env, message="clicking the player button did not open Reframe's native popup"):
    popup_url = f"chrome-extension://{env.extension_id}/src/popup/popup.html"
    wait_until(lambda: env.sw.evaluate("""async url => {
        const contexts = await chrome.runtime.getContexts({ contextTypes: ['POPUP'], documentUrls: [url] });
        return contexts.length === 1;
    }""", popup_url), message)


def check_native_control_over_crop(env, selector):
    control = env.pg.locator(selector).first
    check(control.is_visible(), f"native control hidden by the crop: {selector}")
    control.click(trial=True, timeout=2500)


@e2e
def twitch_player_button_opens_menu(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    found = wait_button(env)
    check(found["bar"] == "player-controls__right-control-group", f"wrong bar: {found}")
    check('data-a-target="player-settings-button"' in env.js(
        f"document.querySelector('{BUTTON}').nextElementSibling.innerHTML"), f"not before the settings button: {found}")
    check(found["label"] == "Open Reframe menu" and found["title"] == "Open Reframe menu", f"wrong label: {found}")
    check(found["pressed"] is None, f"the menu button should not have aria-pressed: {found}")
    check(found["icon"], f"missing icon path: {found}")
    check(found["classes"] == "tw-button", f"the button should copy the neighbor classes: {found}")
    check(env.js(f"document.querySelector('{BUTTON}').className") == "tw-slot", "the wrapper should copy the neighbor")
    check(env.popup_contexts() == 0, "the popup should start closed")
    click_button(env)
    wait_popup_open(env)
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    check_native_control_over_crop(env, '[data-a-target="player-settings-button"]')
    after = place(env)
    check(after["label"] == "Open Reframe menu" and after["pressed"] is None and after["icon"] == found["icon"],
          f"the button changed while Reframe was open: {after}")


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
    wait_popup_open(env)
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
    wait_popup_open(env)
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    check_native_control_over_crop(env, 'button[data-testid="video-player-theatre-mode"]')
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "expected one overlay")


@e2e
def player_button_stays_visible_across_reframe_states(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    initial = wait_button(env)
    env.open_crop()
    env.pg.wait_for_timeout(400)
    check(tip_place(env) is None, "the first-use tip appeared over the open crop")

    def check_unchanged(context):
        env.pg.wait_for_timeout(300)
        current = place(env)
        check(current and current != "duplicated", f"the button disappeared {context}: {current}")
        check(current["label"] == "Open Reframe menu" and current["title"] == "Open Reframe menu",
              f"unexpected label {context}: {current}")
        check(current["pressed"] is None, f"unexpected aria-pressed {context}: {current}")
        check(current["icon"] == initial["icon"], f"the icon changed {context}: {current}")

    check_unchanged("with the crop open")

    env.js("window.__showAd()")
    wait_until(lambda: env.stream_visible() == "true", "the ad did not show the full stream")
    check_unchanged("during an ad break")
    env.js("window.__hideAd()")
    wait_until(lambda: env.stream_visible() == "false", "the crop did not come back after the ad")

    env.js("window.savedVideo = document.querySelector('#v'); savedVideo.remove()")
    env.pg.locator(f'{ROOT}[data-stream-crop-suspended-state="true"]').wait_for(state="attached")
    check_unchanged("while suspended")
    env.js("document.querySelector('#player').prepend(savedVideo); savedVideo.play()")
    wait_until(lambda: env.menu_state().get("suspended") is False, "the crop did not resume after the video returned")

    env.open_frame_editor()
    check_unchanged("in the frame editor")


@e2e
def player_button_falls_back_when_open_popup_fails(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    window_id = env.sw_tab_call("tab.windowId")
    env.sw.evaluate("""() => {
        globalThis.__openPopupCalls = [];
        chrome.action.openPopup = (options) => {
            globalThis.__openPopupCalls.push(options);
            return Promise.reject(new Error('blocked'));
        };
    }""")

    click_button(env)
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    calls = env.sw.evaluate("globalThis.__openPopupCalls")
    check(calls == [{"windowId": window_id}], f"expected one openPopup call with windowId {window_id}, got {calls}")
    check(env.popup_contexts() == 0, "no popup should have opened when openPopup rejected")

    click_button(env)
    wait_until(lambda: env.stream_visible() == "true", "fallback did not show the full stream")
    click_button(env)
    wait_until(lambda: env.stream_visible() == "false", "fallback did not return to the zoomed region")
    calls = env.sw.evaluate("globalThis.__openPopupCalls")
    check(len(calls) == 3, f"expected openPopup to be attempted on every click, got {calls}")

    env.js("window.__showAd()")
    wait_until(lambda: env.menu_state().get("adBreak") is True, "the ad break did not start")
    click_button(env)
    wait_until(lambda: env.toast() == "Use the Reframe icon in the Chrome toolbar to open the menu.",
               "the button did nothing during an ad break when openPopup rejected")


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
def player_button_without_profile_opens_menu(env):
    env.open_twitch()
    wait_until(lambda: tip_place(env), "the tip did not appear")
    click_button(env)
    wait_popup_open(env)
    wait_until(lambda: not env.exists(TIP), "the tip stayed after clicking the button")
    wait_until(lambda: tip_seen(env) is True, "clicking the button did not mark it as seen")
    check(env.toast() is None, f"unexpected toast: {env.toast()}")
    check(env.stored() is None, "opening the menu should not save a profile")


@e2e
def player_button_without_profile_falls_back_to_editor(env):
    env.open_twitch()
    wait_until(lambda: tip_place(env), "the tip did not appear")
    env.sw.evaluate("chrome.action.openPopup = undefined")
    click_button(env)
    env.pg.wait_for_selector(EDITOR, timeout=5000)
    wait_until(lambda: not env.exists(TIP), "the tip stayed after clicking the button")
    wait_until(lambda: tip_seen(env) is True, "clicking the button did not mark it as seen")
    check(env.toast() is None, f"unexpected toast: {env.toast()}")
    check(env.stored() is None, "opening the editor should not save a profile")
