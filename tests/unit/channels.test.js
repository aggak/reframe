const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore } = require("./load");

const core = loadCore();
const key = (channel) => `${core.PROFILE_KEY_PREFIX}${channel}`;

test("getChannelProfileKey uses the first path segment in lower case", () => {
  assert.equal(core.getChannelProfileKey("/SomeStreamer"), key("somestreamer"));
  assert.equal(core.getChannelProfileKey("/some_streamer_1/"), key("some_streamer_1"));
  assert.equal(core.getChannelProfileKey("/streamer/videos"), key("streamer"));
  assert.equal(core.getChannelProfileKey("//streamer"), key("streamer"));
});

test("getChannelProfileKey rejects the home page and empty input", () => {
  assert.equal(core.getChannelProfileKey("/"), null);
  assert.equal(core.getChannelProfileKey(""), null);
  assert.equal(core.getChannelProfileKey(), null);
});

test("getChannelProfileKey rejects reserved Twitch paths in any case", () => {
  for (const reserved of ["directory", "settings", "videos", "search", "following", "drops", "p", "u", "wallet"]) {
    assert.equal(core.getChannelProfileKey(`/${reserved}`), null, reserved);
    assert.equal(core.getChannelProfileKey(`/${reserved.toUpperCase()}/extra`), null, reserved);
  }
});

test("getChannelProfileKey rejects names with characters Twitch does not allow", () => {
  for (const pathname of ["/some-streamer", "/streamer.tv", "/stréamer", "/%20", "/@streamer"]) {
    assert.equal(core.getChannelProfileKey(pathname), null, pathname);
  }
});

test("getPointsChannelFromUrl accepts only a channel page on www.twitch.tv", () => {
  assert.equal(core.getPointsChannelFromUrl("https://www.twitch.tv/SomeStreamer"), "somestreamer");
  assert.equal(core.getPointsChannelFromUrl("https://www.twitch.tv/somestreamer/"), "somestreamer");
  assert.equal(core.getPointsChannelFromUrl("https://www.twitch.tv/somestreamer?referrer=raid"), "somestreamer");
  assert.equal(core.getPointsChannelFromUrl("https://www.twitch.tv/somestreamer/videos"), null);
  assert.equal(core.getPointsChannelFromUrl("https://twitch.tv/somestreamer"), null);
  assert.equal(core.getPointsChannelFromUrl("http://www.twitch.tv/somestreamer"), null);
  assert.equal(core.getPointsChannelFromUrl("https://www.twitch.tv.example.com/somestreamer"), null);
  assert.equal(core.getPointsChannelFromUrl("https://www.twitch.tv/directory"), null);
  assert.equal(core.getPointsChannelFromUrl(`https://www.twitch.tv/${"a".repeat(26)}`), null);
  assert.equal(core.getPointsChannelFromUrl(`https://www.twitch.tv/${"a".repeat(25)}`), "a".repeat(25));
  assert.equal(core.getPointsChannelFromUrl("not a url"), null);
  assert.equal(core.getPointsChannelFromUrl(undefined), null);
});

test("getChannelPointsKey normalizes the channel name", () => {
  const prefix = core.CHANNEL_POINTS_KEY_PREFIX;
  assert.equal(core.getChannelPointsKey(" @SomeStreamer "), `${prefix}somestreamer`);
  assert.equal(core.getChannelPointsKey("a".repeat(25)), `${prefix}${"a".repeat(25)}`);
  assert.equal(core.getChannelPointsKey("a".repeat(26)), null);
  assert.equal(core.getChannelPointsKey("directory"), null);
  assert.equal(core.getChannelPointsKey("some-streamer"), null);
  assert.equal(core.getChannelPointsKey(""), null);
  assert.equal(core.getChannelPointsKey(42), null);
  assert.equal(core.getChannelPointsKey(null), null);
});
