from harness import CROP, EDITOR, ROOT, Menu, check, e2e, profile_store, wait_until, with_language, with_site_access

BUTTON = "#reframe-player-button"
PLAYER_BUTTON = "[data-stream-crop-player-button]"
PLAYER_MENU = "#reframe-player-menu"
PLAYER_MENU_FRAME = "[data-stream-crop-player-menu-frame]"
PLACE = """() => { const own = document.querySelectorAll('#reframe-player-button');
  if (own.length !== 1) return own.length ? 'duplicated' : null;
  const element = own[0];
  const button = element.matches('button') ? element : element.querySelector('button');
  return { bar: element.parentElement.className, next: element.nextElementSibling?.outerHTML.slice(0, 80) ?? null,
    label: button.getAttribute('aria-label'), title: button.title, pressed: button.getAttribute('aria-pressed'),
    expanded: button.getAttribute('aria-expanded'),
    icon: button.querySelector('svg path')?.getAttribute('d') ?? null, classes: button.className,
    depth: element.querySelectorAll('*').length }; }"""


def place(env):
    return env.js(PLACE)


def wait_button(env, message="the player button did not appear"):
    return wait_until(lambda: place(env), message)


def click_button(env):
    env.pg.click(f"{BUTTON} button, button{BUTTON}", timeout=5000)


def button_focused(env):
    return env.js("""() => {
        const el = document.querySelector('#reframe-player-button');
        const button = el?.matches('button') ? el : el?.querySelector('button');
        return Boolean(button && document.activeElement === button);
    }""")


def wait_player_menu(env, view="home", container=None, message="clicking the player button did not open the in-page menu"):
    wait_until(lambda: env.exists(PLAYER_MENU), message)
    if container:
        check(env.exists(f"{container} {PLAYER_MENU}"),
              f"the in-page menu should sit inside {container}")
    def get_frame():
        handle = env.pg.query_selector(PLAYER_MENU_FRAME)
        if not handle:
            return None
        frame = handle.content_frame()
        if not frame:
            return None
        try:
            ready = frame.evaluate("Boolean(document.querySelector('.popup'))")
        except Exception:
            return None
        return frame if ready else None
    frame = wait_until(get_frame, "the in-page menu iframe did not load")
    menu = Menu(frame)
    if view:
        menu.wait_view(view)
    return menu


CHOICE = '[data-menu="choose-profile-switcher"]'


def choose_profile(menu, profile_id="p1"):
    menu.page.click(f'.popup {CHOICE} input[value="{profile_id}"]', timeout=5000)


def open_crop_from_player(env, container=None):
    click_button(env)
    menu = wait_player_menu(env, "choose-profile", container=container)
    choose_profile(menu)
    menu.wait_view("home")
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    return menu


def menu_focused(env, menu):
    in_frame = env.js(f"document.activeElement === document.querySelector('{PLAYER_MENU_FRAME}')")
    return in_frame and menu.js("""(() => {
        const active = document.activeElement;
        return Boolean(active && active !== document.body && document.querySelector('#popup-menu').contains(active));
    })()""")


def wait_player_menu_closed(env, message="the in-page menu did not close"):
    wait_until(lambda: not env.exists(PLAYER_MENU), message)


def menu_box(env):
    return env.js("""() => {
        const panel = document.querySelector('#reframe-player-menu');
        if (!panel) return null;
        const r = panel.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
    }""")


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
    check(found["expanded"] == "false", f"the menu button should start collapsed: {found}")
    check(found["icon"], f"missing icon path: {found}")
    check(found["classes"] == "tw-button", f"the button should copy the neighbor classes: {found}")
    check(env.js(f"document.querySelector('{BUTTON}').className") == "tw-slot", "the wrapper should copy the neighbor")
    check(env.popup_contexts() == 0, "the popup should start closed")
    env.sw.evaluate("""() => {
        globalThis.__openPopupCalls = 0;
        chrome.action.openPopup = () => {
            globalThis.__openPopupCalls += 1;
            return Promise.resolve();
        };
    }""")
    menu = open_crop_from_player(env, container="#player")
    check(env.sw.evaluate("globalThis.__openPopupCalls") == 0, "chrome.action.openPopup should not be called")
    check(env.popup_contexts() == 0, "no browser toolbar popup should open")
    check_native_control_over_crop(env, '[data-a-target="player-settings-button"]')
    after = place(env)
    check(after["label"] == "Open Reframe menu" and after["pressed"] is None and after["icon"] == found["icon"],
          f"the button changed while Reframe was open: {after}")
    check(after["expanded"] == "true", f"the menu button should be expanded: {after}")
    home_box = menu_box(env)
    check(home_box["width"] >= 300 and home_box["height"] > 150, f"unexpected home menu size: {home_box}")

    menu.show("profiles")
    check(menu.js("document.querySelector('#popup-heading').textContent") == "Profiles", "profiles view did not render")
    menu.click("back")
    menu.wait_view("home")
    menu.show("display")
    check(menu.js("document.querySelector('#popup-heading').textContent") == "Display", "display view did not render")
    wait_until(lambda: (menu_box(env) or {}).get("height") != home_box["height"],
               f"menu height did not adapt between views: {home_box} vs {menu_box(env)}")
    menu.click("back")
    menu.wait_view("home")


def panel_state(env):
    return env.js("""() => { const panel = document.querySelector('#reframe-player-menu');
      if (!panel) return null;
      const style = getComputedStyle(panel);
      return { opacity: Number(style.opacity), height: panel.getBoundingClientRect().height,
        loading: panel.getAttribute('data-stream-crop-player-menu-loading'),
        motion: panel.getAttribute('data-stream-crop-player-menu-motion'),
        transitionProperty: style.transitionProperty, transitionDuration: style.transitionDuration,
        transitionTiming: style.transitionTimingFunction }; }""")


def install_open_sampler(env):
    env.js("""() => { window.__openSamples = [];
      const sample = () => { const panel = document.querySelector('#reframe-player-menu');
        if (panel) { const style = getComputedStyle(panel);
          window.__openSamples.push({ opacity: Number(style.opacity),
            height: panel.getBoundingClientRect().height,
            shift: new DOMMatrixReadOnly(style.transform).m42 }); }
        if (window.__openSamples.length < 400) requestAnimationFrame(sample); };
      requestAnimationFrame(sample); }""")


def install_close_sampler(env):
    env.js("""() => { window.__closeSamples = []; const start = performance.now();
      const sample = () => { const panel = document.querySelector('#reframe-player-menu');
        window.__closeSamples.push(panel ? { at: performance.now() - start, opacity: Number(getComputedStyle(panel).opacity),
          closing: panel.getAttribute('data-stream-crop-player-menu-closing') } : null);
        if (panel) requestAnimationFrame(sample); };
      sample(); }""")


def check_appears_without_growing(env, message):
    wait_until(lambda: (panel_state(env) or {}).get("opacity") == 1,
               "the player menu never became visible")
    state = panel_state(env)
    samples = env.js("window.__openSamples")
    check(samples, f"no opening frames were sampled: {message}")
    check(samples[0]["opacity"] == 0, f"the menu was visible before its content was ready: {samples[:4]}")
    visible = [sample for sample in samples if sample["opacity"] > 0]
    check(visible, f"the menu never appeared in the sampled frames: {message}")
    final_height = state["height"]
    check(all(abs(sample["height"] - final_height) <= 1 for sample in visible),
          f"the menu changed height after appearing: visible={visible} final={final_height}")
    check(state["loading"] is None, f"the menu stayed in the loading state: {state}")
    check(any(0 < sample["opacity"] < 1 for sample in samples),
          f"the menu should fade in through partial opacity on {message}: {samples[:8]}")
    return state


def menu_gap(env, container):
    return env.js(f"""() => {{ const menu = document.querySelector('#reframe-player-menu').getBoundingClientRect();
      const element = document.querySelector('#reframe-player-button');
      const button = (element.matches('button') ? element : element.querySelector('button')).getBoundingClientRect();
      const player = document.querySelector({container!r}).getBoundingClientRect();
      return {{ above: button.top - menu.bottom, rightVsButton: menu.right - button.right,
        insetFromPlayer: player.right - menu.right }}; }}""")


def close_by_button(env):
    install_close_sampler(env)
    click_button(env)
    wait_player_menu_closed(env)
    return [sample for sample in env.js("window.__closeSamples") if sample]


def check_closes_at_once(env, message):
    samples = close_by_button(env)
    check(all(sample["closing"] is None and sample["opacity"] == 1 for sample in samples),
          f"{message} should close the menu at once: {samples}")


def check_reduced_motion(env, container):
    env.pg.emulate_media(reduced_motion="reduce")
    install_open_sampler(env)
    click_button(env)
    wait_player_menu(env, "choose-profile", container=container)
    wait_until(lambda: (panel_state(env) or {}).get("opacity") == 1,
               "the menu did not appear with reduced motion")
    reduced = panel_state(env)
    check(reduced["transitionDuration"] in ("0s", ""), f"reduced motion should drop the animation: {reduced}")
    samples = env.js("window.__openSamples")
    check(all(sample["opacity"] in (0, 1) and abs(sample["shift"]) < 0.01 for sample in samples if sample["opacity"] > 0),
          f"reduced motion still animated the opening: {samples[:8]}")
    check_closes_at_once(env, "reduced motion")


@e2e
def player_menu_fades_in_on_twitch_like_its_settings_menu(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    install_open_sampler(env)
    click_button(env)
    wait_player_menu(env, "choose-profile", container="#player")
    state = check_appears_without_growing(env, "twitch")
    check(state["motion"] == "twitch", f"the menu should use the Twitch motion: {state}")
    check(state["transitionDuration"] == "0.15s" and state["transitionTiming"] == "ease",
          f"Twitch should fade the menu in over 150 ms with ease: {state}")
    gap = menu_gap(env, "#player")
    check(abs(gap["above"] - 4.75) < 0.5 and abs(gap["rightVsButton"]) < 0.5,
          f"the menu should sit 4.75 px above the Twitch button and end at its right edge: {gap}")
    check_closes_at_once(env, "Twitch")
    check_reduced_motion(env, "#player")


@e2e
@with_site_access
def player_menu_slides_in_on_kick_like_its_settings_menu(env):
    env.seed({"__stream_crop_profile:kick/canala": profile_store(["One"])})
    env.open_site("kick", "/canala")
    wait_button(env)
    install_open_sampler(env)
    click_button(env)
    wait_player_menu(env, "choose-profile", container="#injected-channel-player")
    state = check_appears_without_growing(env, "kick")
    check(state["motion"] == "kick", f"the menu should use the Kick motion: {state}")
    check(state["transitionDuration"] == "0.4s, 0.4s" and "transform" in state["transitionProperty"]
          and state["transitionTiming"].startswith("cubic-bezier(0.16, 1, 0.3, 1)"),
          f"Kick should animate opacity and position over 400 ms: {state}")
    samples = env.js("window.__openSamples")
    check(any(sample["opacity"] > 0 and -2 < sample["shift"] < -0.01 for sample in samples),
          f"Kick should slide the menu down from 2 px above: {samples[:12]}")
    check(abs(samples[-1]["shift"]) < 0.01, f"the Kick menu did not settle in place: {samples[-1]}")
    gap = menu_gap(env, "#injected-channel-player")
    check(abs(gap["above"] - 4.75) < 0.5, f"the menu should sit 4.75 px above the Kick button: {gap}")
    check_closes_at_once(env, "Kick")
    check_reduced_motion(env, "#injected-channel-player")


@e2e
@with_site_access
def player_menu_fades_on_youtube_and_respects_reduced_motion(env):
    env.seed({"__stream_crop_profile:youtube/@canala": profile_store(["One"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    wait_button(env)
    install_open_sampler(env)
    click_button(env)
    wait_player_menu(env, "choose-profile", container="#movie_player")
    state = check_appears_without_growing(env, "youtube")
    check(state["motion"] == "youtube", f"the menu should use the YouTube motion: {state}")
    check(state["transitionDuration"] == "0.1s" and state["transitionTiming"] == "cubic-bezier(0, 0, 0.2, 1)",
          f"YouTube should fade in over 100 ms: {state}")
    gap = menu_gap(env, "#movie_player")
    check(abs(gap["above"] - 14) < 0.5 and abs(gap["insetFromPlayer"] - 12) < 0.5,
          f"the menu should sit 14 px above the YouTube button and 12 px from the player edge: {gap}")
    samples = close_by_button(env)
    fading = [sample for sample in samples if sample["closing"] == "true"]
    check(any(0 < sample["opacity"] < 1 for sample in fading),
          f"YouTube should fade the menu out before removing it: {samples}")
    check(fading and fading[-1]["at"] < 400, f"the YouTube closing fade took too long: {samples}")
    check_reduced_motion(env, "#movie_player")


@e2e
@with_site_access
def player_menu_closes_on_clicks_outside_the_youtube_player(env):
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    wait_button(env)
    click_button(env)
    wait_player_menu(env, None, container="#movie_player")
    env.pg.mouse.click(1200, 100)
    wait_player_menu_closed(env, "a click outside the YouTube player did not close the menu")
    click_button(env)
    wait_player_menu(env, None, container="#movie_player")
    env.pg.mouse.click(800, 610)
    wait_player_menu_closed(env, "a click below the YouTube player did not close the menu")
    env.js("""() => {
      const search = document.createElement('input');
      search.id = 'search';
      search.style.cssText = 'position:absolute;left:1000px;top:20px';
      document.getElementById('masthead').append(search);
    }""")
    click_button(env)
    wait_player_menu(env, None, container="#movie_player")
    env.pg.click("#search")
    wait_player_menu_closed(env, "a click on the YouTube search did not close the menu")
    check(env.js("document.activeElement.id") == "search", "closing the menu stole the search focus")
    click_button(env)
    wait_player_menu(env, None, container="#movie_player")
    env.pg.mouse.click(100, 100)
    wait_player_menu_closed(env, "a click on the YouTube video did not close the menu")
    click_button(env)
    wait_player_menu(env, None, container="#movie_player")
    env.pg.frame_locator("#chat").locator("#send").click()
    wait_player_menu_closed(env, "a click inside the YouTube chat frame did not close the menu")
    click_button(env)
    wait_player_menu(env, None, container="#movie_player")
    wait_until(lambda: env.js(f"document.activeElement?.matches('{PLAYER_MENU_FRAME}') ?? false"),
               "the YouTube menu never took the focus")
    env.js(f"document.querySelector('{BUTTON} button, button{BUTTON}').focus()")
    env.pg.wait_for_timeout(200)
    check(env.js("document.activeElement.tagName") == "BUTTON", "the Reframe button did not keep the focus")
    env.pg.frame_locator("#chat").locator("#send").click()
    wait_player_menu_closed(env, "a click inside the YouTube chat frame did not close the menu while the page had focus")


@e2e
@with_site_access
def kick_player_button_returns_with_the_first_controls_frame(env):
    env.open_site("kick", "/canala")
    wait_button(env)
    for cycle in range(3):
        env.js("document.getElementById('controls').replaceChildren()")
        env.pg.wait_for_timeout(200)
        samples = env.js("""() => new Promise(resolve => {
          const samples = [];
          window.__buildControls();
          const start = performance.now();
          const sample = () => {
            const button = document.querySelector('#reframe-player-button');
            const native = document.querySelector('[data-testid="video-player-fullscreen"]');
            const style = button && getComputedStyle(button);
            samples.push({ native: Boolean(native && native.getBoundingClientRect().width),
              button: Boolean(button && button.getBoundingClientRect().width),
              opacity: style && Number(style.opacity), visibility: style?.visibility, transform: style?.transform,
              animations: button?.getAnimations({ subtree: true }).length ?? 0 });
            if (performance.now() - start < 250) requestAnimationFrame(sample);
            else resolve(samples);
          };
          requestAnimationFrame(sample);
        })""")
        check(samples and all(sample["native"] and sample["button"] for sample in samples),
              f"the Kick button missed a controls frame on cycle {cycle}: {samples}")
        check(all(sample["visibility"] == "visible" for sample in samples),
              f"the Kick button was hidden after the controls returned on cycle {cycle}: {samples}")
        check(all(sample["opacity"] == 1 and sample["transform"] == "none"
                  and sample["animations"] == 0 for sample in samples),
              f"the Kick button animated its return on cycle {cycle}: {samples}")


IDLE_HIDE_MS = 1500


def player_point(env, container, x, y):
    return env.js(f"() => {{ const r = document.querySelector({container!r}).getBoundingClientRect(); "
                  f"return {{x: r.left + {x}, y: r.top + {y}, left: r.left, bottom: r.bottom}}; }}")


def check_controls_visible_for(env, ms, message):
    for _ in range(int(ms / 300)):
        env.pg.wait_for_timeout(300)
        check(env.exists(PLAYER_MENU), f"the Reframe menu closed {message}")
        check(not env.js("window.__controlsHidden()"), f"the player controls hid {message}")


def check_controls_stay_while_menu_is_open(env, container):
    wait_button(env)
    env.js(f"window.__idleHideControls({IDLE_HIDE_MS})")
    click_button(env)
    wait_player_menu(env, None, container=container)
    box = menu_box(env)
    env.pg.mouse.move(box["left"] + 40, box["top"] + 40)
    check_controls_visible_for(env, IDLE_HIDE_MS * 2.4, "while the pointer rested over the Reframe menu")
    point = player_point(env, container, 60, 60)
    env.pg.mouse.move(point["x"], point["y"], steps=4)
    check_controls_visible_for(env, IDLE_HIDE_MS * 2.4, "while the pointer rested over the video")
    env.pg.mouse.move(point["left"] + 100, point["bottom"] + 40, steps=4)
    check_controls_visible_for(env, IDLE_HIDE_MS * 1.6, "after the pointer left the player")
    env.pg.keyboard.press("Escape")
    wait_player_menu_closed(env)
    wait_until(lambda: env.js("window.__controlsHidden()"),
               "the player controls never hid again after the Reframe menu closed", timeout=IDLE_HIDE_MS / 1000 + 3)


@e2e
def player_menu_keeps_twitch_controls_visible(env):
    env.open_twitch()
    check_controls_stay_while_menu_is_open(env, "#player")


@e2e
def player_menu_closes_on_the_twitch_video_without_flashing_the_controls(env):
    env.open_twitch()
    wait_button(env)
    env.js(f"window.__idleHideControls({IDLE_HIDE_MS})")
    click_button(env)
    wait_player_menu(env, None, container="#player")
    point = player_point(env, "#player", 60, 60)
    env.pg.mouse.move(point["x"], point["y"], steps=4)
    env.pg.wait_for_timeout(IDLE_HIDE_MS * 1.6)
    check(env.exists(PLAYER_MENU), "the Reframe menu closed while the pointer rested over the video")
    check(not env.js("document.querySelector('.video-player__default-player').classList.contains('video-player__inactive')"),
          "the Twitch player went idle while the Reframe menu was open, unlike its own menus")
    env.js("""() => {
        window.__closeFrames = [];
        document.addEventListener('pointerdown', () => {
            const sample = () => {
                window.__closeFrames.push(window.__controlsHidden());
                if (window.__closeFrames.length < 20) requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
        }, { capture: true, once: true });
    }""")
    env.pg.mouse.down()
    env.pg.mouse.up()
    wait_player_menu_closed(env, "a click on the video did not close the Reframe menu")
    wait_until(lambda: len(env.js("window.__closeFrames")) >= 20, "the frames after the click were not sampled")
    frames = env.js("window.__closeFrames")
    check(not any(frames), f"the Twitch controls flashed hidden when the Reframe menu closed: {frames}")
    wait_until(lambda: env.js("window.__controlsHidden()"),
               "the Twitch controls never hid again after the Reframe menu closed", timeout=IDLE_HIDE_MS / 1000 + 3)


@e2e
@with_site_access
def player_menu_keeps_youtube_controls_visible(env):
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    check_controls_stay_while_menu_is_open(env, "#movie_player")


def open_kick_menu_with_idle_controls(env):
    point = player_point(env, "#injected-channel-player", 60, 60)
    env.pg.mouse.move(point["x"], point["y"])
    env.pg.mouse.move(point["x"] + 5, point["y"] + 5)
    wait_until(lambda: not env.js("window.__controlsHidden()"), "the Kick controls did not wake up")
    wait_button(env)
    click_button(env)
    wait_player_menu(env, None, container="#injected-channel-player")
    return point


@e2e
@with_site_access
def player_menu_closes_with_the_kick_controls(env):
    env.open_site("kick", "/canala")
    wait_button(env)
    env.js(f"window.__idleHideControls({IDLE_HIDE_MS})")
    open_kick_menu_with_idle_controls(env)
    box = menu_box(env)
    env.pg.mouse.move(box["left"] + 40, box["top"] + 40, steps=4)
    check_controls_visible_for(env, IDLE_HIDE_MS * 2.4, "while the pointer rested over the Reframe menu on Kick")
    point = player_point(env, "#injected-channel-player", 60, 60)
    env.pg.mouse.move(point["x"], point["y"], steps=4)
    wait_until(lambda: env.js("window.__controlsHidden()"),
               "the Kick controls stayed while the pointer rested over the video", timeout=IDLE_HIDE_MS / 1000 + 2)
    wait_player_menu_closed(env, "the Reframe menu stayed open after the Kick controls hid")
    point = open_kick_menu_with_idle_controls(env)
    env.pg.mouse.move(point["left"] + 100, point["bottom"] + 40, steps=4)
    wait_until(lambda: env.js("window.__controlsHidden()"), "the Kick controls stayed after the pointer left the player",
               timeout=1.0)
    wait_player_menu_closed(env, "the Reframe menu stayed open after the pointer left the Kick player")


def chat_mouseouts_after_leaving_the_window(env):
    box = env.js("() => { const r = document.getElementById('chat-input').getBoundingClientRect(); "
                 "return {x: r.left + r.width / 2, y: r.top + r.height / 2}; }")
    env.js("() => { window.__chatMouseouts = 0; }")
    env.pg.mouse.move(box["x"], box["y"], steps=4)
    env.pg.mouse.move(box["x"], -20, steps=4)
    env.pg.wait_for_timeout(150)
    return env.js("window.__chatMouseouts")


@e2e
def player_menu_lets_the_chat_see_the_pointer_leave(env):
    env.open_twitch()
    wait_button(env)
    env.js("""() => { document.getElementById('chat-input')
      .addEventListener('mouseout', () => { window.__chatMouseouts++; }); }""")
    closed = chat_mouseouts_after_leaving_the_window(env)
    check(closed > 0, f"the chat input never saw the pointer leave with the menu closed: {closed}")
    click_button(env)
    wait_player_menu(env, None, container="#player")
    opened = chat_mouseouts_after_leaving_the_window(env)
    check(opened == closed,
          f"the chat input saw {opened} mouseout events with the Reframe menu open and {closed} with it closed")


@e2e
def player_menu_opens_even_if_the_frame_never_reports_a_height(env):
    env.open_twitch()
    wait_button(env)
    env.js("""() => { window.__blockedFrame = false;
      new MutationObserver(() => { const frame = document.querySelector('[data-stream-crop-player-menu-frame]');
        if (frame && !window.__blockedFrame) { window.__blockedFrame = true; frame.src = 'about:blank'; } })
        .observe(document.documentElement, { childList: true, subtree: true }); }""")
    click_button(env)
    wait_until(lambda: (panel_state(env) or {}).get("opacity") == 1,
               "the menu stayed hidden when the frame never reported a height", timeout=5.0)
    state = panel_state(env)
    check(state["loading"] is None, f"the fallback left the menu in the loading state: {state}")
    check(state["height"] >= 120, f"the fallback menu has no usable height: {state}")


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
    open_crop_from_player(env, container="#movie_player")
    check_native_control_over_crop(env, ".ytp-settings-button")


@e2e
@with_site_access
def kick_player_button_uses_the_fallback_anchor(env):
    env.seed({"__stream_crop_profile:kick/canala": profile_store(["One"])})
    env.open_site("kick", "/canala")
    found = wait_button(env)
    check('data-testid="video-player-clip"' in found["next"], f"not before the clip button: {found}")
    attrs = kick_button_attributes(env)
    check(attrs == ["button", "transparent", "md", "true", None, None],
          f"the button should copy the icon-only control's look, not its state or test id: {attrs}")
    env.js("window.__buildControls(false)")
    found = wait_until(lambda: (place(env) or {}).get("next") if place(env) != "duplicated" else None,
                       "the button did not return without the clip button")
    check('data-testid="video-player-pip"' in found, f"not before the pip button: {found}")
    attrs = kick_button_attributes(env)
    check(attrs[2] == "md", f"with pip as the anchor the button should copy pip, not the smaller quality control: {attrs}")
    env.js("window.__buildControls(false, false)")
    found = wait_until(lambda: (place(env) or {}) if 'video-player-theatre-mode' in str(place(env)) else None,
                       "the button did not return without the clip and pip buttons")
    check(found["next"].startswith('<button class="kick-btn" data-testid="video-player-theatre-mode"'),
          f"not before the theatre button: {found}")
    check(found["bar"] == "kick-wrap" and found["classes"] == "kick-btn",
          f"the theatre fallback should anchor on the button, not its wrapper: {found}")
    open_crop_from_player(env, container="#injected-channel-player")
    check_native_control_over_crop(env, 'button[data-testid="video-player-theatre-mode"]')
    check(env.js(f"document.querySelectorAll('{ROOT}').length") == 1, "expected one overlay")


def kick_button_attributes(env):
    return env.js("""(() => { const b = document.querySelector('[data-stream-crop-player-button]');
      return ['data-slot', 'data-variant', 'data-size', 'data-icon-only', 'data-state', 'data-testid']
        .map((name) => b.getAttribute(name)); })()""")


@e2e
@with_site_access
def kick_player_button_falls_back_to_fullscreen(env):
    env.seed({"__stream_crop_profile:kick/canala": profile_store(["One"])})
    env.open_site("kick", "/canala")
    wait_button(env)
    env.js("window.__buildControls(false, false, false)")
    wait_until(lambda: 'video-player-fullscreen' in str((place(env) or {}).get("next")),
               "the button did not return before the fullscreen control")
    check(kick_button_attributes(env)[2] == "md",
          f"the button should take the look of a full size control: {kick_button_attributes(env)}")


@e2e
@with_site_access
def player_menu_stays_inside_the_kick_player_with_a_fixed_bar(env):
    env.seed({"__stream_crop_profile:kick/canala": profile_store(["One", "Two"])})
    env.open_site("kick", "/canala")
    wait_button(env)
    env.js("""Object.assign(document.querySelector('#controls').style, {
      position: 'fixed', bottom: '0', right: '440px', zIndex: '20'
    })""")
    click_button(env)
    wait_player_menu(env, "choose-profile", container="#injected-channel-player")
    player_bottom = env.js("document.querySelector('#injected-channel-player').getBoundingClientRect().bottom")

    def inside():
        box = menu_box(env)
        return box and box["top"] >= 0 and box["bottom"] <= player_bottom

    wait_until(inside, f"the menu left the visible player: {menu_box(env)} below {player_bottom}")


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
def player_menu_closes_and_restores_focus_and_runs_commands(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)

    open_crop_from_player(env, container="#player")
    click_button(env)
    wait_player_menu_closed(env, "a second click on the button did not close the menu")
    wait_until(lambda: button_focused(env), "focus did not return to the button after a second click")

    click_button(env)
    menu = wait_player_menu(env, "home")
    menu.click("display-link")
    menu.wait_view("display")
    env.pg.keyboard.press("Escape")
    menu.wait_view("home")
    env.pg.keyboard.press("Escape")
    wait_player_menu_closed(env, "Escape inside the menu did not close it")
    wait_until(lambda: button_focused(env), "focus did not return to the button after Escape")

    click_button(env)
    wait_player_menu(env, "home")
    env.pg.click("#chat-messages", timeout=5000)
    wait_player_menu_closed(env, "clicking outside did not close the menu")
    wait_until(lambda: button_focused(env), "focus did not return to the button after clicking outside")

    click_button(env)
    wait_player_menu(env, "home")
    env.pg.click("#chat-input", timeout=5000)
    wait_player_menu_closed(env, "clicking the chat input did not close the menu")
    env.pg.wait_for_timeout(100)
    check(env.js("document.activeElement?.id") == "chat-input",
          "clicking the chat input should leave the cursor in the chat")
    env.pg.keyboard.type("hi")
    check(env.js("document.querySelector('#chat-input').value") == "hi", "typing after the click did not reach the chat")

    env.pg.click(f"{ROOT} [data-stream-crop-watch-stream]", timeout=5000)
    wait_until(lambda: env.stream_visible() == "true", "clicking the crop did not show the full stream")
    click_button(env)
    menu = wait_player_menu(env, "home")
    actions = menu.page.locator(".menu-list button:visible").evaluate_all(
        "(buttons) => buttons.map(button => button.dataset.menu)")
    check(actions == ["return-to-crop", "profiles-link", "edit-frame", "display-link", "close-view"],
          f"unexpected order of the in-page menu actions: {actions}")
    check(menu.page.get_by_role("button", name="Change area", exact=True).is_visible(),
          "the in-page edit action should be named Change area")
    check(menu.page.locator(".menu-stream").is_hidden(), "the audio bar should not appear in the player menu")
    menu.click("return-to-crop")
    wait_until(lambda: env.stream_visible() == "false", "return-to-crop from the in-page menu did not restore the crop")

    menu.show("display")
    menu.click("expand-window")
    wait_until(lambda: env.menu_state().get("viewMode") == "fullscreen",
               "toggling expand-window from the in-page menu did not update viewMode")
    menu.click("back")
    menu.wait_view("home")
    menu.click("close-view")
    wait_until(lambda: not env.exists(ROOT), "close-view from the in-page menu did not close Reframe")
    wait_player_menu_closed(env, "closing Reframe did not close the in-page menu")
    wait_until(lambda: button_focused(env), "focus did not return to the button when the menu closed itself")


@e2e
@with_language("pt-BR")
def toolbar_and_player_menus_share_action_order_and_icons(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    open_crop_from_player(env)
    click_button(env)
    wait_player_menu_closed(env)
    env.pg.click(f"{ROOT} [data-stream-crop-watch-stream]", timeout=5000)
    wait_until(lambda: env.stream_visible() == "true", "clicking the crop did not show the full stream")
    click_button(env)
    player = wait_player_menu(env)

    def actions(menu):
        return menu.page.locator(".menu-list button:visible").evaluate_all("""buttons => buttons.map(button => {
            const slot = button.querySelector('[data-stream-crop-icon-slot]');
            const icons = slot?.querySelectorAll('svg[data-stream-crop-icon-active="true"]');
            const icon = icons?.length === 1 ? icons[0] : null;
            if (!icon) return { action: button.dataset.menu, valid: false };
            const bounds = icon.getBBox();
            const { color, strokeWidth } = getComputedStyle(icon);
            const { backgroundColor, borderRadius } = getComputedStyle(slot);
            return { action: button.dataset.menu, name: icon.dataset.streamCropIcon,
                valid: icon.namespaceURI === 'http://www.w3.org/2000/svg'
                    && bounds.width > 0 && bounds.height > 0 && icon.getClientRects().length > 0
                    && icon.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
                color, strokeWidth, backgroundColor, borderRadius, drawing: icon.innerHTML };
        })""")

    player_actions = actions(player)
    check([action["action"] for action in player_actions] == [
        "return-to-crop", "profiles-link", "edit-frame", "display-link", "close-view",
    ], f"unexpected player action order: {player_actions}")
    check(all(action["valid"] and action["name"] for action in player_actions),
          f"player actions should each have one valid active icon: {player_actions}")
    check(player.page.get_by_role("button", name="Alterar área", exact=True).is_visible(),
          "the player menu should name the edit action Alterar área")
    check(player.page.locator(".menu-stream").is_hidden(), "the audio bar should be hidden in the player")

    toolbar = env.open_menu(expect="home")
    toolbar_actions = actions(toolbar)
    check(toolbar_actions == player_actions, f"toolbar action order or icons differ: {toolbar_actions}")
    check(toolbar.page.get_by_role("button", name="Alterar área", exact=True).is_visible(),
          "the toolbar menu should name the edit action Alterar área")
    check(toolbar.page.locator(".menu-stream").is_visible(), "the audio bar should be visible in the toolbar")


@e2e
@with_site_access
def player_menu_truncates_a_single_wide_profile_without_horizontal_overflow(env):
    env.seed({"__stream_crop_profile:kick/canala": profile_store(["WWWWWWWWWWWWWWWWWWWW"])})
    env.open_site("kick", "/canala")
    wait_button(env)
    click_button(env)
    menu = wait_player_menu(env, "choose-profile", container="#injected-channel-player")
    choose_profile(menu)
    menu.wait_view("home")
    sizes = menu.js("""(() => {
        const button = document.querySelector('[data-menu="profiles-link"]');
        const list = button.closest('.menu-list');
        const value = button.querySelector('.menu-row-value');
        const row = button.getBoundingClientRect();
        const bounds = list.getBoundingClientRect();
        const style = getComputedStyle(button);
        return { documentWidth: document.documentElement.scrollWidth,
            viewportWidth: document.documentElement.clientWidth,
            left: row.left, right: row.right, listLeft: bounds.left, listRight: bounds.right,
            marginLeft: parseFloat(style.marginLeft), marginRight: parseFloat(style.marginRight),
            valueWidth: value.clientWidth, textWidth: value.scrollWidth,
            overflow: getComputedStyle(value).textOverflow };
    })()""")
    check(sizes["documentWidth"] == sizes["viewportWidth"], f"the menu overflows horizontally: {sizes}")
    check(sizes["left"] >= sizes["listLeft"] + sizes["marginLeft"] - 1
          and sizes["right"] <= sizes["listRight"] - sizes["marginRight"] + 1,
          f"the Profiles button exceeds its list and row margins: {sizes}")
    check(sizes["textWidth"] > sizes["valueWidth"] and sizes["overflow"] == "ellipsis",
          f"the wide profile name should end with an ellipsis: {sizes}")


@e2e
def player_menu_has_no_focus_ring_when_opened_with_the_mouse(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    env.pg.bring_to_front()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile", container="#player")
    check(menu.js("document.querySelectorAll(':focus-visible').length") == 0,
          "opening the profile chooser with the mouse should not show a focus ring")
    choose_profile(menu)
    menu.wait_view("home")
    click_button(env)
    wait_player_menu_closed(env)
    click_button(env)
    menu = wait_player_menu(env, "home")
    check(menu.js("document.querySelectorAll(':focus-visible').length") == 0,
          "opening the active menu with the mouse should not show a focus ring")
    menu.page.hover('[data-menu="profiles-link"]')
    check(menu.js("document.querySelectorAll(':focus-visible').length") == 0,
          "hovering another row should not reveal a focus ring")
    env.pg.keyboard.press("Tab")
    check(menu.js("document.querySelectorAll(':focus-visible').length") > 0,
          "switching to the keyboard should show the focus ring")
    check(menu.js("""(() => {
        const style = getComputedStyle(document.activeElement);
        return parseFloat(style.outlineOffset) <= -parseFloat(style.outlineWidth);
    })()"""), "the keyboard focus ring should stay inside the row")


@e2e
def player_menu_takes_focus_when_opened_from_the_keyboard(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    env.pg.bring_to_front()
    env.js("""(() => { const el = document.querySelector('#reframe-player-button');
        (el.matches('button') ? el : el.querySelector('button')).focus(); })()""")
    env.pg.keyboard.press("Enter")
    menu = wait_player_menu(env, "choose-profile", container="#player")
    wait_until(lambda: menu_focused(env, menu), "opening the menu did not move focus to its first control")
    check(menu.js("document.activeElement.matches('input[value=\"p1\"]:checked')"),
          "the active profile should take focus when the profile list opens")
    check(menu.js("document.activeElement.matches(':focus-visible')"),
          "opening the menu with the keyboard should show the focus ring")
    menu.js("void (window.__firstFocused = document.activeElement)")
    env.pg.keyboard.press("Tab")
    check(menu_focused(env, menu), "Tab left the menu instead of moving to its next control")
    check(menu.js("document.activeElement !== window.__firstFocused"), "Tab did not move inside the menu")
    env.pg.keyboard.press("Escape")
    wait_player_menu_closed(env, "Escape did not close the menu opened from the keyboard")
    wait_until(lambda: button_focused(env), "focus did not return to the button after Escape")

    env.pg.keyboard.press("Enter")
    menu = wait_player_menu(env, "choose-profile")
    wait_until(lambda: menu_focused(env, menu), "reopening the menu did not move focus into it")
    env.pg.keyboard.press("Space")
    menu.wait_view("home", "choosing a profile with the keyboard did not open the crop view")
    env.pg.wait_for_selector(CROP, state="attached")
    wait_until(lambda: menu_focused(env, menu), "focus left the menu after choosing a profile")


@e2e
def player_menu_sits_by_the_button_inside_a_transformed_player(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    env.js("document.body.style.paddingTop = '120px'; document.querySelector('#layout').style.transform = 'translateX(40px)'")
    click_button(env)
    wait_player_menu(env, "choose-profile", container="#player")

    def placed():
        menu = menu_box(env)
        button = env.js("""(() => { const el = document.querySelector('#reframe-player-button');
            const r = (el.matches('button') ? el : el.querySelector('button')).getBoundingClientRect();
            return { top: r.top, right: r.right }; })()""")
        ok = abs(menu["bottom"] - (button["top"] - 4.75)) <= 1 and abs(menu["right"] - button["right"]) <= 1
        return {"menu": menu, "button": button} if ok else None

    wait_until(placed, f"the menu is not next to the button in a transformed player: {menu_box(env)}")


@e2e
def player_menu_closes_when_controls_are_replaced_or_the_channel_changes(env):
    env.seed({
        "__stream_crop_profile:canala": profile_store(["First channel"]),
        "__stream_crop_profile:canalb": profile_store(["Second channel"]),
    })
    env.open_twitch()
    wait_button(env)
    click_button(env)
    wait_player_menu(env, "choose-profile")
    env.js("""(() => {
      window.__buildControls();
      document.querySelector('#player').style.width = '880px';
    })()""")
    wait_player_menu_closed(env, "the menu stayed open after its button was replaced")
    wait_button(env)
    check(place(env)["expanded"] == "false", "the replacement button should start collapsed")
    wait_until(lambda: button_focused(env), "the focus did not return to the replacement button")

    click_button(env)
    wait_player_menu(env, "choose-profile")
    env.js("window.__goto('/canalb', false)")
    wait_player_menu_closed(env, "the old channel's menu stayed open after navigation")
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    env.pg.wait_for_timeout(400)
    check(env.exists(PLAYER_MENU), "the menu reopened on the new channel closed by itself")
    check("Second channel" in menu.page.locator(CHOICE).inner_text(), "the new channel's profile did not load")


@e2e
@with_site_access
def player_menu_fits_a_narrow_youtube_player_and_grows_back(env):
    env.seed({"__stream_crop_profile:youtube/@canala": profile_store(["One", "Two"])})
    env.open_site("youtube", "/watch?v=jNQXAC9IVRw")
    wait_button(env)
    env.js("""Object.assign(document.querySelector('#movie_player').style, {
      width: '290px', height: '250px', overflow: 'hidden'
    })""")
    click_button(env)
    menu = wait_player_menu(env, "choose-profile", container="#movie_player")

    def fits():
        box = menu_box(env)
        return box and box["left"] >= 0 and box["right"] <= 290 and box["bottom"] <= 250

    wait_until(fits, "the profile chooser overflowed the player")
    env.js("document.querySelector('#movie_player').style.width = '190px'")

    def fits_tiny():
        box = menu_box(env)
        return box and box["left"] >= 0 and box["right"] <= 190 and box["bottom"] <= 250
    wait_until(fits_tiny, f"the profile chooser left a 190 px player: {menu_box(env)}")
    env.js("document.querySelector('#movie_player').style.width = '640px'")
    wait_until(lambda: abs(menu_box(env)["width"] - 312) <= 1, "the menu stayed narrow after the player grew")
    choose_profile(menu, "p2")
    menu.wait_view("home")
    check(env.menu_state()["profiles"]["activeProfileId"] == "p2", "the selected profile did not become active")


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


WATCH_TIP = """() => { window.__tipChanges = []; const tip = document.querySelector('[data-stream-crop-player-tip]');
  let last = tip.hidden; new MutationObserver(() => { if (tip.hidden !== last) window.__tipChanges.push(last = tip.hidden); })
    .observe(tip, { attributes: true, attributeFilter: ['hidden'] }); }"""


@e2e
def player_tip_stays_still_under_the_mouse(env):
    env.open_twitch()
    env.js("window.__autoHideControls()")
    env.pg.mouse.move(300, 200)
    found = wait_until(lambda: tip_place(env), "the tip did not appear")
    env.js(WATCH_TIP)
    env.pg.mouse.move(found["tip"]["left"] + 20, (found["tip"]["top"] + found["tip"]["bottom"]) / 2)
    for step in range(10):
        env.pg.wait_for_timeout(150)
        env.pg.mouse.move(found["tip"]["left"] + 21 + step % 2, (found["tip"]["top"] + found["tip"]["bottom"]) / 2)
    check(env.js("window.__controlToggles") >= 1, "the fake player did not hide its controls when the mouse left it")
    check(env.js("window.__tipChanges") == [], f"the tip blinked under the mouse: {env.js('window.__tipChanges')}")
    check(tip_place(env), "the tip was not visible under the mouse")
    env.pg.click(f"{TIP} [data-stream-crop-player-tip-close]", timeout=5000)
    wait_until(lambda: not env.exists(TIP), "the tip stayed after closing it")


@e2e
def player_tip_follows_the_player_controls(env):
    env.open_twitch()
    wait_until(lambda: tip_place(env), "the tip did not appear")
    env.js(WATCH_TIP)
    env.js("window.__hideControls(true)")
    env.pg.wait_for_timeout(600)
    env.js("window.__hideControls(false)")
    env.pg.wait_for_timeout(300)
    check(env.js("window.__tipChanges") == [], f"the tip blinked with the controls: {env.js('window.__tipChanges')}")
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
    menu = wait_player_menu(env, "empty", container="#player")
    wait_until(lambda: not env.exists(TIP), "the tip stayed after clicking the button")
    wait_until(lambda: tip_seen(env) is True, "clicking the button did not mark it as seen")
    check(env.toast() is None, f"unexpected toast: {env.toast()}")
    check(env.stored() is None, "opening the menu should not save a profile")
    menu.click("select-frame")
    wait_player_menu_closed(env, "starting frame selection did not close the in-page menu")
    env.pg.wait_for_selector(EDITOR, timeout=5000)


CHOICES = f"""() => [...document.querySelectorAll('.popup {CHOICE} .menu-profile')].map(option => ({{
  id: option.querySelector('input').value, checked: option.querySelector('input').checked,
  name: option.querySelector('input').parentElement.textContent.replace(
    option.querySelector('.menu-profile-shortcut')?.textContent ?? '', '').trim(),
  shortcut: option.querySelector('.menu-profile-shortcut')?.textContent ?? null }}))"""

SHORTCUTS = """() => chrome.commands.getAll().then(commands => Object.fromEntries(commands
  .filter(({ name }) => name.startsWith('activate-profile-')).map(({ name, shortcut }) => [name, shortcut])))"""


@e2e
def player_button_lists_profiles_without_starting_the_crop(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"], active=1)})
    env.open_twitch()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile", container="#player")
    env.pg.wait_for_timeout(400)
    check(not env.exists(CROP), "opening the menu from the player button started the crop")
    check(env.stored()["activeProfileId"] == "p2", "opening the menu changed the active profile")
    choices = wait_until(lambda: (lambda found: len(found) == 2 and found)(menu.js(CHOICES)),
                         "the menu did not list the channel profiles")
    check([choice["id"] for choice in choices] == ["p1", "p2"], f"unexpected profile order {choices}")
    check([choice["checked"] for choice in choices] == [False, True], f"the active profile is not marked {choices}")
    shortcuts = menu.js(SHORTCUTS)
    expected = [shortcuts.get(f"activate-profile-{slot}") or "" for slot in (1, 2)]
    wait_until(lambda: [choice["shortcut"] for choice in menu.js(CHOICES)] == expected,
               f"the profile shortcuts were not shown, expected {expected}, got {menu.js(CHOICES)}")
    check(not menu.hidden("select-new-frame"), "the new frame button should be offered below the profile limit")
    choose_profile(menu, "p1")
    menu.wait_view("home")
    env.pg.wait_for_selector(CROP, state="attached")
    env.wait_drawing()
    wait_until(lambda: env.menu_state()["profiles"]["activeProfileId"] == "p1",
               "the chosen profile was not used to start the crop")
    wait_until(lambda: env.stored()["activeProfileId"] == "p1", "the chosen profile was not saved as active")


@e2e
def player_menu_refuses_unknown_profiles(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    result = menu.send("start-profile", {"profileId": "nope"})
    check(result.get("ok") is False and result.get("reason") == "unknown-profile",
          f"an unknown profile should be refused, got {result}")
    env.pg.wait_for_timeout(300)
    check(not env.exists(CROP), "an unknown profile started the crop")
    menu.wait_view("choose-profile")


@e2e
def player_menu_selects_a_new_frame_as_a_new_profile(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    menu.click("select-new-frame")
    wait_player_menu_closed(env, "selecting a new frame did not close the in-page menu")
    env.pg.wait_for_selector(EDITOR, timeout=5000)
    check(len(env.stored()["profiles"]) == 1, "the new frame should only be saved after confirming it")


@e2e
def player_menu_hides_new_frame_at_the_profile_limit(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two", "Three"])})
    env.open_twitch()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    wait_until(lambda: len(menu.js(CHOICES)) == 3, "the menu did not list the three profiles")
    check(menu.hidden("select-new-frame"), "the new frame button should be hidden at the profile limit")


@e2e
def toolbar_menu_still_starts_the_crop(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"], active=1)})
    env.open_twitch()
    menu = env.open_menu()
    check(menu.view() == "home", f"the toolbar menu showed {menu.view()}")
    wait_until(lambda: env.menu_state()["profiles"]["activeProfileId"] == "p2",
               "the toolbar menu did not start the active profile")


COUNT_COMMANDS = """() => { window.__commands = [];
  const send = port.postMessage.bind(port);
  port.postMessage = (message) => { window.__commands.push(message.command); return send(message); }; }"""

STATUS = """() => ({ state: document.querySelector('.status').dataset.state,
  title: document.querySelector('#popup-title').textContent })"""

RESTORE_VIDEO = """() => { const video = document.createElement('video'); video.id = 'v'; video.autoplay = true;
  video.muted = true; video.style.cssText = 'width:100%;height:100%'; video.srcObject = makeStream();
  document.getElementById('player').prepend(video); }"""


def started_profiles(menu):
    return [command for command in menu.js("window.__commands") if command == "start-profile"]


def focused_hook(menu):
    return menu.js("""(() => { const active = document.activeElement;
      return active?.dataset.menu ?? (active?.type === 'radio' ? `radio:${active.value}` : active?.tagName); })()""")


def wait_status(menu, title):
    return wait_until(lambda: (s := menu.js(STATUS))["state"] == "error" and s["title"] == title and s,
                      f"the in-page menu did not show the error {title!r}", timeout=16)


@e2e
def player_menu_arrow_keys_only_move_between_profiles(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two", "Three"])})
    env.open_twitch()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    wait_until(lambda: focused_hook(menu) == "radio:p1", "the active profile did not get the focus")
    menu.js(COUNT_COMMANDS)
    env.pg.keyboard.press("ArrowDown")
    env.pg.keyboard.press("ArrowDown")
    wait_until(lambda: focused_hook(menu) == "radio:p3", "the arrow keys did not move to the third profile")
    env.pg.wait_for_timeout(400)
    check(started_profiles(menu) == [], f"the arrow keys started a profile: {menu.js('window.__commands')}")
    check(not env.exists(CROP), "the arrow keys started the crop")
    check(menu.view() == "choose-profile", f"the arrow keys left the profile list for {menu.view()}")
    env.pg.keyboard.press("Enter")
    menu.wait_view("home")
    env.pg.wait_for_selector(CROP, state="attached")
    wait_until(lambda: env.menu_state()["profiles"]["activeProfileId"] == "p3",
               "Enter did not start the focused profile")
    check(started_profiles(menu) == ["start-profile"], f"Enter sent {menu.js('window.__commands')}")


@e2e
def player_menu_sends_one_start_per_activation(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    menu.js(COUNT_COMMANDS)
    choose_profile(menu, "p2")
    menu.wait_view("home")
    env.pg.wait_for_timeout(300)
    check(started_profiles(menu) == ["start-profile"], f"a click sent {menu.js('window.__commands')}")
    check(env.in_content_script("() => StreamCropSession.getAutoStartSuppressedKey()") is None,
          "starting from the player menu kept automatic start suppressed")
    env.close_crop()
    wait_player_menu_closed(env)
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    wait_until(lambda: focused_hook(menu) == "radio:p2", "the active profile did not get the focus")
    check(env.in_content_script("() => StreamCropSession.getAutoStartSuppressedKey()") is not None,
          "closing the crop should suppress automatic start")
    menu.js(COUNT_COMMANDS)
    env.pg.keyboard.press(" ")
    menu.wait_view("home")
    env.pg.wait_for_timeout(300)
    check(started_profiles(menu) == ["start-profile"], f"Space sent {menu.js('window.__commands')}")
    check(env.in_content_script("() => StreamCropSession.getAutoStartSuppressedKey()") is None,
          "starting from the player menu kept automatic start suppressed")


@e2e
def toolbar_menu_starts_the_crop_while_the_player_menu_loads(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    env.js("document.getElementById('v').remove()")
    click_button(env)
    menu = wait_player_menu(env, "loading")
    wait_until(lambda: env.menu_state() == {"view": "starting", "waitingForVideo": True},
               "the player menu did not wait for the video")
    result = env.sw_tab_call("openCropInTab(tab.id)")
    check(result == {"ok": True}, f"openCropInTab returned {result}")
    env.js(RESTORE_VIDEO)
    env.pg.wait_for_selector(CROP, state="attached", timeout=8000)
    env.wait_drawing()
    menu.wait_view("home")


@e2e
def player_menu_keeps_focus_when_the_profile_list_empties(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    wait_until(lambda: focused_hook(menu) == "radio:p1", "the active profile did not get the focus")
    env.sw.evaluate("chrome.storage.local.remove('__stream_crop_profile:canala')")
    env.pg.keyboard.press(" ")
    menu.wait_view("empty")
    wait_until(lambda: focused_hook(menu) == "select-frame",
               f"the focus did not move to select frame, it is on {focused_hook(menu)}")


@e2e
def player_menu_reloads_when_a_new_frame_cannot_be_added(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two"])})
    env.open_twitch()
    click_button(env)
    menu = wait_player_menu(env, "choose-profile")
    env.seed({"__stream_crop_profile:canala": profile_store(["One", "Two", "Three"])})
    menu.page.focus('.popup [data-menu="select-new-frame"]')
    env.pg.keyboard.press("Enter")
    wait_until(lambda: len(menu.js(CHOICES)) == 3, "the menu did not reload the profiles")
    check(menu.hidden("select-new-frame"), "the new frame button stayed at the profile limit")
    check(not env.exists(EDITOR), "the frame editor opened beyond the profile limit")
    wait_until(lambda: focused_hook(menu) == "radio:p1",
               f"the focus did not stay in the profile list, it is on {focused_hook(menu)}")


@e2e
def player_menu_explains_a_missing_video(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    env.js("document.getElementById('v').remove()")
    click_button(env)
    menu = wait_player_menu(env, None)
    wait_status(menu, "Could not find the video")
    check(not env.exists(CROP), "the crop started without a video")
    env.js(RESTORE_VIDEO)
    env.pg.wait_for_function("document.getElementById('v').videoWidth > 0")
    menu.page.focus("#retry-open")
    env.pg.keyboard.press("Enter")
    menu.wait_view("choose-profile", "Try again did not show the profile list once the video was back")
    wait_until(lambda: focused_hook(menu) == "radio:p1",
               f"the focus did not reach the profile list, it is on {focused_hook(menu)}")


FAIL_READS = """() => { globalThis.__get ??= chrome.storage.local.get;
  chrome.storage.local.get = () => Promise.reject(new Error("storage failed")); }"""

RESTORE_READS = "() => { chrome.storage.local.get = globalThis.__get; }"


def forget_read_errors(env):
    env.page_errors[:] = [error for error in env.page_errors if "could not read saved profiles" not in error]


@e2e
def player_menu_explains_unreadable_profiles(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    wait_button(env)
    env.in_content_script(FAIL_READS)
    click_button(env)
    menu = wait_player_menu(env, None)
    wait_status(menu, "Could not load your profiles")
    forget_read_errors(env)
    check(not env.exists(CROP), "the crop started without the saved profiles")
    env.in_content_script(RESTORE_READS)
    menu.page.focus("#retry-open")
    env.pg.keyboard.press("Enter")
    menu.wait_view("choose-profile", "Try again did not show the profile list")
    wait_until(lambda: focused_hook(menu) == "radio:p1", "the active profile did not get the focus")
    env.in_content_script(FAIL_READS)
    env.pg.keyboard.press(" ")
    wait_status(menu, "Could not load your profiles")
    forget_read_errors(env)
    env.in_content_script(RESTORE_READS)
    result = env.sw_tab_call("openCropInTab(tab.id)")
    check(result == {"ok": True}, f"openCropInTab returned {result}")
    menu.wait_view("home")
    wait_until(lambda: menu_focused(env, menu),
               f"the focus did not reach the menu after the error, it is on {focused_hook(menu)}")
