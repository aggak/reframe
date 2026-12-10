import sys

sys.dont_write_bytecode = True

import argparse
import time
import traceback
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import harness
import test_crop
import test_editor
import test_profiles
import test_thumbnails
import test_auto_start
import test_navigation
import test_popup
import test_vod
import test_sites
import test_player_button
import test_welcome


def main():
    parser = argparse.ArgumentParser(description="Run the Reframe end-to-end tests in headless Chromium.")
    parser.add_argument("filters", nargs="*", help="run only tests whose name contains one of these words")
    parser.add_argument("--extension", default=str(HERE.parents[1]), help="extension folder (default: this repository)")
    args = parser.parse_args()

    extension = Path(args.extension).expanduser().resolve()
    tests = [test for test in harness.TESTS
             if not args.filters or any(word in test.__name__ for word in args.filters)]
    if not tests:
        print("No test matches", " ".join(args.filters))
        return 2

    failures = []
    started = time.monotonic()
    with sync_playwright() as playwright:
        for test in tests:
            test_started = time.monotonic()
            env = None
            error = None
            try:
                env = harness.Env(playwright, extension, site_access=getattr(test, "site_access", False),
                                  keep_welcome=getattr(test, "keep_welcome", False),
                                  language=getattr(test, "language", "en-US"))
                test(env)
                if env.page_errors:
                    raise harness.TestFailure("page errors: " + " | ".join(env.page_errors[:3]))
            except harness.TestFailure as failure:
                error = str(failure)
            except Exception as exception:
                error = "".join(traceback.format_exception_only(exception)).strip()
                error += "\n" + "".join(traceback.format_tb(exception.__traceback__)[-2:]).rstrip()
            finally:
                if env is not None:
                    env.close()
            elapsed = time.monotonic() - test_started
            if error is None:
                print(f"PASS  {test.__name__} ({elapsed:.1f}s)", flush=True)
            else:
                failures.append(test.__name__)
                print(f"FAIL  {test.__name__} ({elapsed:.1f}s)\n      {error}", flush=True)

    total = time.monotonic() - started
    print(f"\n{len(tests) - len(failures)} passed, {len(failures)} failed in {total:.0f}s")
    for name in failures:
        print(f"  failed: {name}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
