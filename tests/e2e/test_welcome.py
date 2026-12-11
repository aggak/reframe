from harness import check, e2e, keep_welcome, profile_store, wait_until, with_language, with_site_access

ROWS = """[...document.querySelectorAll('#sites .site')].map(row => ({
  site: row.dataset.site, state: row.dataset.state,
  text: row.querySelector('.site-state-text').textContent,
  button: (b => b && !b.hidden ? b.textContent : null)(row.querySelector('button'))
}))"""
HINT = """(() => { const hint = document.querySelector('#site-hint');
  return hint.hidden ? null : { text: document.querySelector('#site-hint-text').textContent,
    buttons: [...hint.querySelectorAll('#site-access li:not([hidden]) button')].map(b => b.ariaLabel) }; })()"""


def rows(page):
    return page.evaluate(ROWS)


def states(page):
    return {row["site"]: row["state"] for row in rows(page)}


def wait_states(page, expected, message):
    wait_until(lambda: states(page) == expected, message)


@e2e
@keep_welcome
def welcome_opens_only_on_install(env):
    page = env.welcome
    check(page.evaluate("document.querySelector('#welcome-title').textContent") == "Welcome to Reframe",
          "the welcome page did not show its title")
    wait_states(page, {"twitch": "allowed", "youtube": "missing", "kick": "missing"},
                "the welcome page did not show which sites need access")
    found = rows(page)
    check([row["button"] for row in found] == [None, "Allow YouTube", "Allow Kick"],
          f"unexpected buttons {found}")
    check(found[0]["text"] == "Ready to use", f"Twitch should be ready, got {found[0]['text']!r}")
    names = page.evaluate("[...document.querySelectorAll('#sites .site-state .visually-hidden')]"
                          ".map(node => node.textContent)")
    check(names == ["Twitch: ", "YouTube: ", "Kick: "],
          f"the status should name its site for screen readers, got {names}")
    pin = page.evaluate("document.querySelector('#pin-description').textContent")
    check("puzzle piece" in pin and "pin" in pin, f"the page did not explain how to pin the icon: {pin!r}")

    for reason in ("update", "chrome_update", "shared_module_update"):
        opened = env.sw.evaluate("reason => openWelcomeOnInstall({reason})", reason)
        check(opened is False, f"the welcome page opened again on {reason}")
    env.sw.evaluate("0")
    check(len(env.welcome_pages()) == 1, f"expected one welcome tab, got {len(env.welcome_pages())}")
    check(env.sw.evaluate("openWelcomeOnInstall({reason: 'install'})") is True,
          "the welcome page did not open on install")
    wait_until(lambda: env.sw.evaluate("0") == 0 and len(env.welcome_pages()) == 2,
               "the install did not open a new welcome tab")


def revoke_optional_sites(env):
    for site in ("youtube", "kick"):
        env.set_site_access(site, False)
        check(not env.has_site_access(site), f"access to {site} was not removed")


@e2e
@with_site_access
@keep_welcome
def welcome_buttons_ask_for_access_and_follow_changes(env):
    page = env.welcome
    revoke_optional_sites(env)
    page.evaluate("""() => { window.__requests = [];
      chrome.permissions.request = async (request) => { window.__requests.push(request); return false; }; }""")
    wait_states(page, {"twitch": "allowed", "youtube": "missing", "kick": "missing"}, "the page did not load")
    page.focus("#sites button[data-site=kick]")
    page.keyboard.press("Enter")
    wait_until(lambda: page.evaluate("window.__requests.length") == 1, "the Kick button did not ask Chrome")
    check(page.evaluate("window.__requests") == [{"origins": ["https://kick.com/*"]}],
          f"unexpected request {page.evaluate('window.__requests')}")
    wait_until(lambda: page.evaluate(
        "!document.querySelector('#sites button[data-site=kick]').hasAttribute('aria-busy')"),
        "the Kick button stayed busy after a refusal")
    check(page.evaluate("document.activeElement === document.querySelector('#sites button[data-site=kick]')"),
          "the focus left the Kick button after a refusal")
    check(states(page)["kick"] == "missing", "a refused request should keep Kick waiting for access")

    page.click("#sites button[data-site=youtube]")
    check(page.evaluate("window.__requests")[-1] == {"origins": ["https://www.youtube.com/*"]},
          "the YouTube button asked for the wrong origin")

    env.set_site_access("youtube", True)
    wait_states(page, {"twitch": "allowed", "youtube": "allowed", "kick": "missing"},
                "the page did not notice that YouTube was allowed")
    found = {row["site"]: row for row in rows(page)}
    check(found["youtube"]["button"] is None and found["youtube"]["text"] == "Ready to use",
          f"YouTube should be ready without a button, got {found['youtube']}")
    wait_until(lambda: "reframe-site-youtube" in {s["id"] for s in env.registered_scripts()},
               "allowing YouTube did not register its script")

    env.set_site_access("youtube", False)
    wait_states(page, {"twitch": "allowed", "youtube": "missing", "kick": "missing"},
                "the page did not notice that YouTube access was removed")


@e2e
@with_site_access
@keep_welcome
def welcome_moves_focus_to_the_state_when_access_is_granted(env):
    page = env.welcome
    revoke_optional_sites(env)
    page.evaluate("""() => { window.__requests = [];
      chrome.permissions.request = (request) => new Promise((resolve) => {
        window.__requests.push(request);
        window.__resolveRequest = resolve;
      }); }""")
    wait_states(page, {"twitch": "allowed", "youtube": "missing", "kick": "missing"}, "the page did not load")
    page.focus("#sites button[data-site=youtube]")
    page.keyboard.press("Enter")
    wait_until(lambda: page.evaluate("window.__requests.length") == 1,
               "the YouTube button did not ask Chrome")
    check(page.evaluate("""(() => { const button = document.querySelector('#sites button[data-site=youtube]');
      return button.getAttribute('aria-busy') === 'true' && button.getAttribute('aria-disabled') === 'true'
        && !button.disabled; })()"""),
          "the button should report that the request is pending without losing focus")

    env.set_site_access("youtube", True)
    page.evaluate("window.__resolveRequest(true)")
    wait_states(page, {"twitch": "allowed", "youtube": "allowed", "kick": "missing"},
                "the page did not notice that YouTube was granted")
    check(page.evaluate(
        "document.activeElement === document.querySelector('#sites .site[data-site=youtube] .site-state')"),
        "the focus should move to the YouTube state when its button disappears")
    check(page.evaluate("document.querySelector('#sites button[data-site=youtube]').hidden"),
          "the YouTube button should disappear once access is granted")


@e2e
@with_site_access
@keep_welcome
def welcome_shows_every_site_ready_when_allowed(env):
    wait_states(env.welcome, {"twitch": "allowed", "youtube": "allowed", "kick": "allowed"},
                "the welcome page should show every site ready")
    check(all(row["button"] is None for row in rows(env.welcome)), "no access button should remain")


@e2e
@keep_welcome
def welcome_shows_a_neutral_state_when_the_query_fails(env):
    page = env.welcome
    page.evaluate("() => { chrome.permissions.contains = async () => { throw new Error('unavailable'); }; }")
    page.evaluate("() => refresh()")
    wait_states(page, {"twitch": "allowed", "youtube": "checking", "kick": "checking"},
                "the page should keep a neutral state when the query fails")
    found = rows(page)
    check(all(row["button"] is None for row in found), f"a failed query should not offer a button: {found}")
    check(all(row["text"] == "Checking access…" for row in found[1:]),
          f"a failed query should not claim permission is missing: {found}")


@e2e
@with_language("pt-BR")
@keep_welcome
def welcome_opens_in_portuguese(env):
    page = env.welcome
    check(page.evaluate("document.documentElement.lang") == "pt-BR", "the page did not switch to Portuguese")
    title = page.evaluate("document.querySelector('#welcome-title').textContent")
    check(title == "Boas-vindas ao Reframe", f"unexpected Portuguese title {title!r}")
    wait_states(page, {"twitch": "allowed", "youtube": "missing", "kick": "missing"},
                "the Portuguese page did not show which sites need access")
    found = {row["site"]: row for row in rows(page)}
    check(found["youtube"]["text"] == "Precisa da sua permissão",
          f"the Portuguese page did not translate the state: {found['youtube']}")


@e2e
@with_site_access
def popup_menu_moves_focus_when_access_is_granted(env):
    revoke_optional_sites(env)
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    page = menu.page
    wait_until(lambda: page.evaluate(HINT), "the popup did not offer the missing sites")
    page.evaluate("""() => { window.__requests = [];
      chrome.permissions.request = (request) => new Promise((resolve) => {
        window.__requests.push(request);
        window.__resolveRequest = resolve;
      }); }""")
    page.locator("#site-hint summary").click()
    page.focus("#site-hint button[data-site=kick]")
    page.keyboard.press("Enter")
    wait_until(lambda: page.evaluate("window.__requests.length") == 1,
               "the hint did not ask Chrome for Kick")
    check(page.evaluate("""(() => { const button = document.querySelector('#site-hint button[data-site=kick]');
      return button.getAttribute('aria-busy') === 'true' && button.getAttribute('aria-disabled') === 'true'
        && !button.disabled; })()"""),
          "the hint button should report that the request is pending while Chrome asks")

    env.set_site_access("kick", True)
    page.evaluate("window.__resolveRequest(true)")
    wait_until(lambda: page.evaluate(HINT) == {"text": "Allow more sites (1)", "buttons": ["Allow YouTube"]},
               "the hint did not drop Kick once it was allowed")
    check(page.evaluate("document.activeElement === document.querySelector('#site-hint button[data-site=youtube]')"),
          "the focus should move to the next site button when the granted one disappears")

    page.keyboard.press("Enter")
    wait_until(lambda: page.evaluate("window.__requests.length") == 2,
               "the YouTube hint button did not ask Chrome")
    env.set_site_access("youtube", True)
    page.evaluate("window.__resolveRequest(true)")
    wait_until(lambda: page.evaluate(HINT) is None, "the hint stayed after every site was allowed")
    check(page.evaluate("document.querySelector('#popup-menu').contains(document.activeElement)"),
          "the focus should move into the menu when the hint disappears")
    check(menu.view() == "home", "the menu should stay on the home view")


@e2e
@with_site_access
def popup_menu_offers_the_sites_still_missing(env):
    revoke_optional_sites(env)
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    page = menu.page
    hint = wait_until(lambda: page.evaluate(HINT), "the popup did not offer the missing sites")
    check(hint == {"text": "Allow more sites (2)", "buttons": ["Allow YouTube", "Allow Kick"]},
          f"unexpected hint {hint}")
    check(not page.locator("#site-access button").first.is_visible(), "the live footer should start collapsed")
    layout = page.evaluate("""() => ({ menu: document.querySelector('#popup-menu').getBoundingClientRect().bottom,
      hint: document.querySelector('#site-hint').getBoundingClientRect().top,
      after: document.querySelector('#popup-menu').nextElementSibling.id })""")
    check(layout["after"] == "site-hint" and layout["hint"] >= layout["menu"],
          f"the hint should sit below the menu, got {layout}")

    page.evaluate("""() => { window.__requests = [];
      chrome.permissions.request = async (request) => { window.__requests.push(request); return false; }; }""")
    page.locator("#site-hint summary").click()
    page.focus("#site-hint button[data-site=kick]")
    page.keyboard.press("Enter")
    wait_until(lambda: page.evaluate("window.__requests") == [{"origins": ["https://kick.com/*"]}],
               "the hint did not ask Chrome for Kick")
    wait_until(lambda: page.evaluate(
        "!document.querySelector('#site-hint button[data-site=kick]').hasAttribute('aria-busy')"),
        "the Kick hint button stayed busy after a refusal")
    check(page.evaluate("document.activeElement === document.querySelector('#site-hint button[data-site=kick]')"),
          "the focus left the Kick hint button after a refusal")
    check(menu.view() == "home", "asking for access should keep the menu open")

    env.set_site_access("youtube", True)
    wait_until(lambda: page.evaluate(HINT) == {"text": "Allow more sites (1)", "buttons": ["Allow Kick"]},
               "the hint did not drop YouTube once it was allowed")
    env.set_site_access("kick", True)
    wait_until(lambda: page.evaluate(HINT) is None, "the hint stayed with every site allowed")
    check(menu.view() == "home", "the menu should stay on the home view")


@e2e
@with_site_access
def popup_menu_hides_the_hint_when_every_site_is_allowed(env):
    env.seed({"__stream_crop_profile:canala": profile_store(["One"])})
    env.open_twitch()
    menu = env.open_menu()
    page = menu.page
    page.evaluate("""() => { const contains = chrome.permissions.contains.bind(chrome.permissions);
      chrome.permissions.contains = async (request) => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        return contains(request);
      };
      window.__hintCheckDone = false;
      refreshSiteOffer().then(() => { window.__hintCheckDone = true; }); }""")
    wait_until(lambda: page.evaluate("window.__hintCheckDone"), "the popup did not finish checking access")
    check(page.evaluate(HINT) is None, "the hint should not show when every site is allowed")
    check(menu.view() == "home", "the menu should stay on the home view")
