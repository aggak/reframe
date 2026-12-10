import json
import shutil
import tempfile
import time
from pathlib import Path

ROOT = "#__stream_crop_root"
CROP = f"{ROOT}[data-stream-crop-stream-visible]"
EDITOR = f"{ROOT}[data-stream-crop-frame-editor]"
PROFILE_KEY = "__stream_crop_profile:"
HERE = Path(__file__).parent
FAKE_PAGE = (HERE / "fake_twitch.html").read_text(encoding="utf-8")
FAKE_YOUTUBE = (HERE / "fake_youtube.html").read_text(encoding="utf-8")
FAKE_KICK = (HERE / "fake_kick.html").read_text(encoding="utf-8")
SITE_ORIGINS = {
    "twitch": "https://www.twitch.tv",
    "youtube": "https://www.youtube.com",
    "kick": "https://kick.com",
}
SITE_SCRIPT_IDS = {"reframe-site-youtube", "reframe-site-kick"}
WELCOME_PATH = "/src/welcome/welcome.html"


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
            "viewMode": "player",
        })
    return {"version": 3, "autoStart": auto_start, "activeProfileId": profiles[active]["id"], "profiles": profiles}


FRAME_HASH = """selector => { const c = document.querySelector(selector);
  if (!c || !c.width || !c.height) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let h = 0; for (let i = 0; i < d.length; i += 4093) h = (h * 31 + d[i]) >>> 0; return h; }"""


class Menu:
    VIEW = """(() => { const popup = document.querySelector('.popup');
      return popup.dataset.phase === 'menu' ? document.querySelector('#popup-menu').dataset.view
        : popup.dataset.phase; })()"""

    def __init__(self, page):
        self.page = page

    def js(self, expression, arg=None):
        return self.page.evaluate(expression, arg)

    def view(self):
        return self.js(self.VIEW)

    def wait_view(self, view, message=None):
        wait_until(lambda: self.view() == view, message or f"the popup did not show the {view} view")

    def control(self, hook):
        return f".popup [data-menu=\"{hook}\"]"

    def click(self, hook):
        self.page.click(self.control(hook), timeout=5000)

    def show(self, view):
        self.click(f"{view}-link")
        self.wait_view(view)

    def text(self, hook):
        return self.js("s => document.querySelector(s)?.textContent ?? ''", self.control(hook))

    def hidden(self, hook):
        return self.js("s => { const e = document.querySelector(s); return !e || e.hidden || !!e.closest('[hidden]'); }",
                       self.control(hook))

    def send(self, command, payload=None):
        return self.js("([command, payload]) => sendCommand(command, payload)", [command, payload or {}])

    def feedback(self):
        return self.js("""() => { const e = document.querySelector('#popup-menu [data-menu="feedback"]');
          return e.hidden ? null : e.querySelector('.menu-feedback-message').textContent; }""")

    def closed(self):
        try:
            self.page.evaluate("0")
        except Exception:
            return True
        return self.page.is_closed()

    def wait_closed(self, message="the popup did not close"):
        wait_until(self.closed, message)


def copy_with_site_access(extension, folder):
    target = Path(folder) / "extension"
    shutil.copytree(extension, target, ignore=shutil.ignore_patterns(".git", "tests", "__pycache__"))
    manifest_path = target / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["host_permissions"] = manifest["host_permissions"] + manifest["optional_host_permissions"]
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return str(target)


class Env:
    def __init__(self, playwright, extension, site_access=False, keep_welcome=False, language="en-US"):
        self._profile_dir = tempfile.TemporaryDirectory(prefix="reframe-e2e-")
        self._extension_dir = None
        if site_access:
            self._extension_dir = tempfile.TemporaryDirectory(prefix="reframe-e2e-ext-", dir="/var/tmp")
            extension = copy_with_site_access(extension, self._extension_dir.name)
        self.extension = extension
        self.page_errors = []
        self.ctx = playwright.chromium.launch_persistent_context(
            self._profile_dir.name, channel="chromium", headless=True, locale=language,
            viewport={"width": 1400, "height": 800},
            args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}",
                  "--autoplay-policy=no-user-gesture-required", f"--lang={language}"])
        self.ctx.route("https://www.twitch.tv/**",
                       lambda route: route.fulfill(status=200, content_type="text/html", body=FAKE_PAGE))
        self.ctx.route("https://www.youtube.com/**",
                       lambda route: route.fulfill(status=200, content_type="text/html", body=FAKE_YOUTUBE))
        self.ctx.route("https://kick.com/**",
                       lambda route: route.fulfill(status=200, content_type="text/html", body=FAKE_KICK))
        self.ctx.route("https://example.com/**",
                       lambda route: route.fulfill(status=200, content_type="text/html", body="<p>example</p>"))
        self.sw = self.ctx.service_workers[0] if self.ctx.service_workers else self.ctx.wait_for_event("serviceworker")
        self.extension_id = self.sw.url.split("/")[2]
        self.pg = None
        self.site = "twitch"
        self.welcome = self.watch(self.wait_welcome())
        if not keep_welcome:
            self.welcome.close()
            self.welcome = None
        if site_access:
            ids = {script["id"] for script in self.registered_scripts()}
            check(ids == SITE_SCRIPT_IDS, f"the site scripts were not registered at startup, got {ids}")

    def is_welcome(self, page):
        return page.url.startswith(f"chrome-extension://{self.extension_id}{WELCOME_PATH}")

    def welcome_pages(self):
        return [page for page in self.ctx.pages if self.is_welcome(page)]

    def wait_welcome(self, timeout=10.0):
        pages = wait_until(lambda: self.sw.evaluate("0") == 0 and self.welcome_pages(),
                           "the welcome page did not open after the install", timeout=timeout)
        check(len(pages) == 1, f"expected one welcome page, got {len(pages)}")
        pages[0].wait_for_load_state()
        return pages[0]

    def close(self):
        try:
            self.ctx.close()
        finally:
            self._profile_dir.cleanup()
            if self._extension_dir is not None:
                self._extension_dir.cleanup()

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
        return self.open_site("twitch", path)

    def open_site(self, site, path, wait_for_script=True):
        page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()
        self.watch(page)
        self.site = site
        page.goto(SITE_ORIGINS[site] + path)
        page.wait_for_function("[...document.querySelectorAll('video')].some(video => video.videoWidth > 0)")
        self.pg = page
        if wait_for_script:
            wait_until(self.content_script_ready, "content script did not load")
        return page

    def extensions_page(self):
        page = self.ctx.new_page()
        page.goto(f"chrome://extensions/?id={self.extension_id}")
        return page

    def set_site_access(self, site, allowed):
        page = self.extensions_page()
        try:
            method = "addHostPermission" if allowed else "removeHostPermission"
            page.evaluate(f"([id, host]) => chrome.developerPrivate.{method}(id, host)",
                          [self.extension_id, SITE_ORIGINS[site] + "/*"])
        finally:
            page.close()

    def has_site_access(self, site):
        return self.sw.evaluate("origin => chrome.permissions.contains({origins: [origin]})",
                                SITE_ORIGINS[site] + "/*")

    def registered_scripts(self):
        return self.sw.evaluate("queueSiteScriptsSync().then(() => chrome.scripting.getRegisteredContentScripts())"
                                ".then(scripts => scripts.map(({id, matches}) => ({id, matches})))")

    def sw_tab_call(self, expression):
        url = SITE_ORIGINS[self.site] + "/*"
        return self.sw.evaluate(
            f"(async () => {{ const [tab] = await chrome.tabs.query({{url: {json.dumps(url)}}});"
            f" return await ({expression}); }})()")

    def in_content_script(self, function):
        return self.sw_tab_call(
            f"chrome.scripting.executeScript({{target: {{tabId: tab.id}}, func: {function}}})"
            ".then(([frame]) => frame.result, () => null)")

    def content_script_ready(self):
        return self.in_content_script("() => globalThis.__streamCropLoaded === true")

    def menu_state(self):
        return self.in_content_script("() => globalThis.StreamCropSession.getMenuState()")

    def send(self, message):
        return self.sw_tab_call(f"chrome.tabs.sendMessage(tab.id, {json.dumps(message)})")

    def command(self, message):
        return self.sw_tab_call(f"sendCropMessageToTab(tab.id, {json.dumps(message)})")

    def open_crop(self):
        result = self.sw_tab_call("openCropInTab(tab.id)")
        check(result == {"ok": True}, f"openCropInTab returned {result}")
        self.pg.wait_for_selector(CROP, state="attached")
        self.wait_drawing()
        return result

    def open_menu(self, expect="crop"):
        tab = self.sw_tab_call("({id: tab.id, url: tab.url})")
        menu = Menu(self.popup(tab, own_window=True))
        if expect == "loading":
            return menu
        menu.wait_view({"crop": "home"}.get(expect, expect))
        if expect == "crop":
            self.pg.wait_for_selector(CROP, state="attached")
            self.wait_drawing()
        return menu

    def open_frame_editor(self):
        menu = self.open_menu()
        menu.click("edit-frame")
        menu.wait_closed("the popup stayed open over the frame editor")
        self.pg.wait_for_selector(EDITOR)

    def close_crop(self):
        menu = self.open_menu()
        menu.click("close-view")
        wait_until(lambda: not self.exists(ROOT), "Reframe did not close")
        menu.wait_closed()

    def popup_contexts(self):
        return self.sw.evaluate("chrome.runtime.getContexts({contextTypes: ['POPUP']}).then(found => found.length)")

    def js(self, expression, arg=None):
        return self.pg.evaluate(expression, arg)

    def exists(self, selector):
        return self.pg.evaluate("s => !!document.querySelector(s)", selector)

    def click(self, selector):
        self.pg.evaluate("s => { const el = document.querySelector(s); if (!el) throw new Error('missing ' + s); el.click(); }",
                         selector)

    def stream_visible(self):
        return self.pg.evaluate(f"document.querySelector('{ROOT}')?.dataset.streamCropStreamVisible ?? null")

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

    def return_hint(self):
        return self.pg.evaluate("""() => { const h = document.querySelector('[data-stream-crop-return-hint]');
          return h?.dataset.streamCropVisible === 'true' ? h.textContent : null; }""")

    def active_element(self):
        return self.pg.evaluate("""() => { const a = document.activeElement;
          return a ? { tag: a.tagName, data: Object.keys(a.dataset), value: a.value ?? null,
            label: a.getAttribute('aria-label') || a.textContent.trim().slice(0, 40) } : null; }""")

    def page_feedback(self):
        return self.pg.evaluate("""() => { const e = document.querySelector('[data-stream-crop-feedback]');
          return e?.dataset.streamCropVisible === 'true'
            ? e.querySelector('[data-stream-crop-feedback-message]').textContent : null; }""")

    def popup(self, tab=None, own_window=False):
        if own_window:
            with self.ctx.expect_page() as created:
                self.sw.evaluate("chrome.windows.create({url: 'about:blank', type: 'popup', focused: false})"
                                 ".then(() => true)")
            page = self.watch(created.value)
        else:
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


def with_site_access(function):
    function.site_access = True
    return function


def keep_welcome(function):
    function.keep_welcome = True
    return function


def with_language(language):
    def decorate(function):
        function.language = language
        return function
    return decorate
