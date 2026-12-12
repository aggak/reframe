# Tests

The tests need no install step in this repository: no `package.json`, no dependencies.

## Unit tests

Pure functions from `src/core.js` and the settings controller from `src/settings.js`, loaded with
`node:vm` and run by Node's built-in test runner.

```sh
node --test tests/unit/*.test.js
```

The files are listed explicitly so the command does not depend on how each Node version searches a
folder.

## End-to-end tests

The extension loaded in headless Chromium against a fake Twitch page (video, audio controls, chat and
in-page navigation), with each test in a fresh browser profile. It needs a Python with Playwright and its
full Chromium (the headless shell cannot load extensions). With uv:

```sh
"$(uv python find --system --no-managed-python)" tests/e2e/run.py
```

Playwright cannot reach the popup that Chrome anchors to the toolbar icon, so the tests open the same
popup page in a window of its own and tell it which tab is the Twitch one. That leaves the Twitch tab
active, as it is under the real popup. One test uses `chrome.action.openPopup()` and checks that the
native popup opens the saved crop in the active Twitch tab.

Pass words to run only the tests whose names contain them, for example
`tests/e2e/run.py shortcut popup`, or `--extension <folder>` to test another copy of the extension.
The exit code is non-zero when a test fails.

For changes to menus and icons, follow the [interface design guide](../DESIGN.md) and run the relevant browser tests in both menu contexts.
