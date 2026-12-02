import json
import tempfile
import time
from pathlib import Path

ROOT = "#__stream_crop_root"
PROFILE_KEY = "__stream_crop_profile:"
FAKE_PAGE = (Path(__file__).parent / "fake_twitch.html").read_text(encoding="utf-8")


class TestFailure(AssertionError):
    pass


def check(condition, message):
    if not condition:
        raise TestFailure(message)


def wait_until(probe, message, timeout=5.0, interval=0.05):
    deadline = time.monotonic() + timeout
    value = None
    while True:
        try:
            value = probe()
        except TestFailure:
            raise
        except Exception as error:
            value = f"<{type(error).__name__}: {str(error).splitlines()[0][:160]}>"
        else:
            if value:
                return value
        if time.monotonic() >= deadline:
            raise TestFailure(f"{message} (last value: {value!r})")
        time.sleep(interval)


def profile_store(names, auto_start=False, active=0):
    profiles = []
    for index, name in enumerate(names):
        profiles.append({
            "id": f"p{index + 1}", "name": name, "shortcutSlot": index + 1,
            "crop": {"x": 0.1 + 0.2 * index, "y": 0.2, "width": 0.4, "height": 0.4},
            "zoom": 1, "viewMode": "player", "fitMode": "contain",
        })
    return {"version": 3, "autoStart": auto_start, "activeProfileId": profiles[active]["id"], "profiles": profiles}


FRAME_HASH = """selector => { const c = document.querySelector(selector);
  if (!c || !c.width || !c.height) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let h = 0; for (let i = 0; i < d.length; i += 4093) h = (h * 31 + d[i]) >>> 0; return h; }"""


class Env:
    def __init__(self, playwright, extension):
        self._profile_dir = tempfile.TemporaryDirectory(prefix="reframe-e2e-")
        self.extension = extension
        self.page_errors = []
        self.ctx = playwright.chromium.launch_persistent_context(
            self._profile_dir.name, channel="chromium", headless=True, locale="en-US",
            viewport={"width": 1400, "height": 800},
            args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}",
                  "--autoplay-policy=no-user-gesture-required", "--lang=en-US"])
        self.ctx.route("https://www.twitch.tv/**",
                       lambda route: route.fulfill(status=200, content_type="text/html", body=FAKE_PAGE))
        self.ctx.route("https://example.com/**",
                       lambda route: route.fulfill(status=200, content_type="text/html", body="<p>example</p>"))
        self.sw = self.ctx.service_workers[0] if self.ctx.service_workers else self.ctx.wait_for_event("serviceworker")
        self.extension_id = self.sw.url.split("/")[2]
        self.pg = None

    def close(self):
        try:
            self.ctx.close()
        finally:
            self._profile_dir.cleanup()

    def watch(self, page):
        page.on("pageerror", lambda error: self.page_errors.append(f"{page.url}: {error}"))
        page.on("console", lambda message: self.page_errors.append(f"{page.url}: {message.text}")
                if message.type == "error" and "favicon" not in message.text else None)
        return page

    def seed(self, data):
        self.sw.evaluate("data => chrome.storage.local.set(data)", data)

    def stored(self, channel="canala"):
        key = PROFILE_KEY + channel
        return self.sw.evaluate("key => chrome.storage.local.get(key)", key).get(key)

    def open_twitch(self, path="/canala"):
        page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()
        self.watch(page)
        page.goto("https://www.twitch.tv" + path)
        page.wait_for_function("document.getElementById('v').videoWidth > 0")
        wait_until(self.content_script_ready, "content script did not load")
        self.pg = page
        return page

    def sw_tab_call(self, expression):
        return self.sw.evaluate(
            "(async () => { const [tab] = await chrome.tabs.query({url: 'https://www.twitch.tv/*'});"
            f" return await ({expression}); }})()")

    def content_script_ready(self):
        return self.sw_tab_call(
            "chrome.tabs.sendMessage(tab.id, {type: 'get-profile-state'}).then(() => true, () => false)")

    def send(self, message):
        return self.sw_tab_call(f"chrome.tabs.sendMessage(tab.id, {json.dumps(message)})")

    def command(self, message):
        return self.sw_tab_call(f"sendCropMessageToTab(tab.id, {json.dumps(message)})")

    def open_crop(self, expect="crop"):
        result = self.sw_tab_call("openCropInTab(tab.id)")
        check(result == {"ok": True}, f"openCropInTab returned {result}")
        selector = {"crop": f"{ROOT} [data-stream-crop-layout-toggle]", "empty": f"{ROOT}[data-stream-crop-empty]"}[expect]
        self.pg.wait_for_selector(selector, state="attached")
        if expect == "crop":
            self.wait_drawing()
        return result

    def js(self, expression, arg=None):
        return self.pg.evaluate(expression, arg)

    def exists(self, selector):
        return self.pg.evaluate("s => !!document.querySelector(s)", selector)

    def click(self, selector):
        self.pg.evaluate("s => { const el = document.querySelector(s); if (!el) throw new Error('missing ' + s); el.click(); }",
                         selector)

    def stream_visible(self):
        return self.pg.evaluate(f"document.querySelector('{ROOT}')?.dataset.streamCropStreamVisible ?? null")

    def menu_open(self):
        return self.pg.evaluate(
            f"!!document.querySelector('{ROOT} [data-stream-crop-control-panel]')?.matches(':popover-open')")

    def close_menu(self):
        if self.menu_open():
            self.pg.keyboard.press("Escape")
            wait_until(lambda: not self.menu_open(), "menu did not close with Escape")

    def open_menu_view(self, view):
        if not self.menu_open():
            self.click(f"{ROOT} [data-stream-crop-menu-toggle]")
            wait_until(self.menu_open, "menu did not open")
        self.click(f"{ROOT} [data-stream-crop-menu-action=\"{view}\"]")
        wait_until(lambda: self.pg.evaluate(
            f"document.querySelector('{ROOT} [data-stream-crop-control-panel]').dataset.streamCropMenuPage") == view,
            f"menu did not show the {view} view")

    def frame_hash(self, selector=f"{ROOT} > canvas"):
        return self.pg.evaluate(FRAME_HASH, selector)

    def wait_drawing(self, selector=f"{ROOT} > canvas", message="the enlarged view is not drawing"):
        first = wait_until(lambda: self.frame_hash(selector), f"{message}: canvas is empty")
        wait_until(lambda: self.frame_hash(selector) not in (None, first), message)

    def assert_frozen(self, selector=f"{ROOT} > canvas", duration=0.8):
        values = set()
        deadline = time.monotonic() + duration
        while time.monotonic() < deadline:
            values.add(self.frame_hash(selector))
            time.sleep(0.1)
        check(None not in values, "the canvas is missing or empty")
        check(len(values) == 1, f"canvas kept drawing ({len(values)} distinct frames)")

    def wait_frames(self, count=2):
        self.pg.evaluate("n => new Promise(r => { const step = () => --n ? requestAnimationFrame(step) : r(); "
                         "requestAnimationFrame(step); })", count)

    def toast(self):
        return self.pg.evaluate("document.querySelector('[data-stream-crop-page-toast-message]')?.textContent ?? null")

    def active_element(self):
        return self.pg.evaluate("""() => { const a = document.activeElement;
          return a ? { tag: a.tagName, data: Object.keys(a.dataset), value: a.value ?? null,
            label: a.getAttribute('aria-label') || a.textContent.trim().slice(0, 40) } : null; }""")

    def popup(self, tab=None):
        page = self.watch(self.ctx.new_page())
        if tab is not None:
            page.add_init_script(
                "const fakeTab = " + json.dumps(tab) + ";"
                "chrome.tabs.query = async () => [fakeTab];")
        page.goto(f"chrome-extension://{self.extension_id}/src/popup/popup.html")
        return page


TESTS = []


def e2e(function):
    TESTS.append(function)
    return function
