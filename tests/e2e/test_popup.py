from harness import ROOT, check, e2e, wait_until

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
    twitch.wait_for_selector(f"{ROOT}[data-stream-crop-empty]", state="attached")
