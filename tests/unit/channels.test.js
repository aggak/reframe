const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore } = require("./load");

const core = loadCore();
const key = (channel) => `${core.PROFILE_KEY_PREFIX}${channel}`;

test("getChannelProfileKey accepts a single path segment in lower case", () => {
  assert.equal(core.getChannelProfileKey("/SomeStreamer"), key("somestreamer"));
  assert.equal(core.getChannelProfileKey("/some_streamer_1/"), key("some_streamer_1"));
  assert.equal(core.getChannelProfileKey("//streamer"), key("streamer"));
});

test("getChannelProfileKey rejects multi-segment channel subpages", () => {
  for (const pathname of ["/streamer/videos", "/gaules/about", "/gaules/clip/abc", "/gaules/schedule", "/popout/gaules/chat"]) {
    assert.equal(core.getChannelProfileKey(pathname), null, pathname);
  }
});

test("getChannelProfileKey rejects the home page and empty input", () => {
  assert.equal(core.getChannelProfileKey("/"), null);
  assert.equal(core.getChannelProfileKey(""), null);
  assert.equal(core.getChannelProfileKey(), null);
});

test("getChannelProfileKey rejects reserved Twitch paths in any case", () => {
  for (const reserved of [
    "directory", "settings", "videos", "search", "following", "drops", "p", "u", "wallet",
    "popout", "moderator", "embed", "login", "signup", "store", "bits", "subscriptions",
    "inventory", "turbo"
  ]) {
    assert.equal(core.getChannelProfileKey(`/${reserved}`), null, reserved);
    assert.equal(core.getChannelProfileKey(`/${reserved.toUpperCase()}/extra`), null, reserved);
  }
});

test("getChannelProfileKey rejects names with characters Twitch does not allow", () => {
  for (const pathname of ["/some-streamer", "/streamer.tv", "/stréamer", "/%20", "/@streamer"]) {
    assert.equal(core.getChannelProfileKey(pathname), null, pathname);
  }
});
