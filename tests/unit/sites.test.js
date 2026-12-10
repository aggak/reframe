const test = require("node:test");
const assert = require("node:assert/strict");
const { loadSites } = require("./load");

const { core, sites } = loadSites();
const twitch = sites.sites.find((site) => site.id === "twitch");
const key = (channel) => `${core.PROFILE_KEY_PREFIX}${channel}`;
const LIVE_KEY_PREFIX_ON_MAIN = "__stream_crop_profile:";

function fakeDocument(links = []) {
  return {
    querySelector(selector) {
      if (selector !== ".channel-info-content a[href]:has(> h1)") return null;
      const href = links[0];
      return href === undefined ? null : { getAttribute: (name) => (name === "href" ? href : null) };
    }
  };
}

function scopeAt(pathname, links = []) {
  return twitch.getScope({ location: { pathname }, document: fakeDocument(links) });
}

test("matchSite finds Twitch by its https origin only", () => {
  assert.equal(sites.matchSite("https://www.twitch.tv/gaules"), twitch);
  assert.equal(sites.matchSite(new URL("https://www.twitch.tv/videos/1")), twitch);
  for (const url of [
    "http://www.twitch.tv/gaules", "https://twitch.tv/gaules", "https://clips.twitch.tv/abc",
    "https://m.twitch.tv/gaules", "https://example.com/gaules", "chrome://extensions", "", null, undefined, "not a url"
  ]) {
    assert.equal(sites.matchSite(url), null, String(url));
  }
});

test("isCandidatePage accepts Twitch live channels and VODs", () => {
  for (const path of ["/gaules", "/Some_Streamer_1/", "/videos/2953504198", "/videos/123/", "/gaules?referrer=raid"]) {
    assert.equal(sites.isCandidatePage(twitch, `https://www.twitch.tv${path}`), true, path);
  }
});

test("isCandidatePage rejects clips, channel subpages and other Twitch pages", () => {
  for (const path of [
    "/", "/directory", "/videos", "/videos/abc", "/videos/1/2", "/gaules/videos", "/gaules/clip/abc",
    "/clip/abc", "/gaules/about", "/popout/gaules/chat", "/some-streamer", "/@streamer"
  ]) {
    assert.equal(sites.isCandidatePage(twitch, `https://www.twitch.tv${path}`), false, path);
  }
});

test("isCandidatePage rejects a URL from another origin or a missing site", () => {
  assert.equal(sites.isCandidatePage(twitch, "https://clips.twitch.tv/gaules"), false);
  assert.equal(sites.isCandidatePage(twitch, "https://example.com/gaules"), false);
  assert.equal(sites.isCandidatePage(null, "https://www.twitch.tv/gaules"), false);
  assert.equal(sites.isCandidatePage(twitch, "not a url"), false);
});

test("Twitch live keys keep the format saved by version 2.1.93", () => {
  assert.equal(core.PROFILE_KEY_PREFIX, LIVE_KEY_PREFIX_ON_MAIN);
  assert.deepEqual({ ...scopeAt("/SomeStreamer") }, { key: `${LIVE_KEY_PREFIX_ON_MAIN}somestreamer`, label: "somestreamer" });
  assert.equal(scopeAt("/some_streamer_1/").key, key("some_streamer_1"));
  assert.equal(scopeAt("//streamer").key, key("streamer"));
});

test("Twitch live scope ignores the channel link in the page", () => {
  assert.equal(scopeAt("/gaules", ["/other"]).key, key("gaules"));
});

test("Twitch scope rejects multi-segment pages, the home page and empty input", () => {
  for (const pathname of ["/streamer/videos", "/gaules/about", "/gaules/clip/abc", "/gaules/schedule", "/popout/gaules/chat", "/", ""]) {
    assert.equal(scopeAt(pathname, ["/gaules"]), null, pathname);
  }
  assert.equal(twitch.getScope({}), null);
});

test("Twitch scope rejects reserved paths in any case", () => {
  for (const reserved of [
    "directory", "settings", "videos", "search", "following", "drops", "p", "u", "wallet",
    "popout", "moderator", "embed", "login", "signup", "store", "bits", "subscriptions",
    "inventory", "turbo"
  ]) {
    assert.equal(scopeAt(`/${reserved}`), null, reserved);
    assert.equal(scopeAt(`/${reserved.toUpperCase()}/extra`), null, reserved);
  }
});

test("Twitch scope rejects names with characters Twitch does not allow", () => {
  for (const pathname of ["/some-streamer", "/streamer.tv", "/stréamer", "/%20", "/@streamer"]) {
    assert.equal(scopeAt(pathname), null, pathname);
  }
});

test("Twitch VOD scope reads the channel from the page and matches the live key", () => {
  const vod = scopeAt("/videos/2953504198", ["/Gaules"]);
  assert.deepEqual({ ...vod }, { ...scopeAt("/gaules") });
  assert.equal(scopeAt("/videos/1/", ["https://www.twitch.tv/gaules"]).key, key("gaules"));
});

test("Twitch VOD scope waits while the page has no valid channel link", () => {
  assert.equal(scopeAt("/videos/2953504198"), null);
  for (const href of ["", "/directory", "/gaules/videos", "https://example.com/gaules", "/some-streamer"]) {
    assert.equal(scopeAt("/videos/2953504198", [href]), null, href);
  }
  assert.equal(twitch.getScope({ location: { pathname: "/videos/1" } }), null);
});

test("Twitch VOD scope ignores a stale channel link left over from another page", () => {
  let href = "/canala";
  let link = { getAttribute: (name) => (name === "href" ? href : null) };
  const doc = {
    querySelector(selector) {
      return selector === ".channel-info-content a[href]:has(> h1)" ? link : null;
    }
  };

  assert.equal(twitch.getScope({ location: { pathname: "/canala" }, document: doc }).key, key("canala"));
  assert.equal(twitch.getScope({ location: { pathname: "/videos/2953504198" }, document: doc }), null);

  link = { getAttribute: (name) => (name === "href" ? "/canalb" : null) };
  assert.equal(twitch.getScope({ location: { pathname: "/videos/2953504198" }, document: doc }).key, key("canalb"));

  assert.equal(twitch.getScope({ location: { pathname: "/videos/9999999999" }, document: doc }), null);

  let updatedHref = "/canalb";
  const reusedLink = { getAttribute: (name) => (name === "href" ? updatedHref : null) };
  link = reusedLink;
  assert.equal(twitch.getScope({ location: { pathname: "/videos/9999999999" }, document: doc }).key, key("canalb"));
  assert.equal(twitch.getScope({ location: { pathname: "/videos/1111111111" }, document: doc }), null);

  updatedHref = "/canalc";
  assert.equal(twitch.getScope({ location: { pathname: "/videos/1111111111" }, document: doc }).key, key("canalc"));
});

const youtube = sites.sites.find((site) => site.id === "youtube");
const kick = sites.sites.find((site) => site.id === "kick");

function youTubeDocument(videoId, href) {
  return {
    querySelector(selector) {
      if (selector !== `ytd-watch-metadata[video-id="${videoId}"]`) return null;
      return {
        querySelector(inner) {
          if (inner !== "ytd-video-owner-renderer a[href]" || href === undefined) return null;
          return { getAttribute: (name) => (name === "href" ? href : null) };
        }
      };
    }
  };
}

function youTubeScopeAt(href, doc = null) {
  return youtube.getScope({ location: { href }, document: doc });
}

test("matchSite finds YouTube and Kick by their https origins only", () => {
  assert.equal(sites.matchSite("https://www.youtube.com/watch?v=jNQXAC9IVRw"), youtube);
  assert.equal(sites.matchSite("https://kick.com/streamer"), kick);
  for (const url of [
    "http://www.youtube.com/watch?v=jNQXAC9IVRw", "https://youtube.com/watch?v=jNQXAC9IVRw",
    "https://m.youtube.com/watch?v=jNQXAC9IVRw", "https://music.youtube.com/watch?v=jNQXAC9IVRw",
    "https://youtu.be/jNQXAC9IVRw", "http://kick.com/streamer", "https://www.kick.com/streamer",
    "https://player.kick.com/streamer"
  ]) {
    assert.equal(sites.matchSite(url), null, url);
  }
});

test("only YouTube and Kick ask for optional access, each to its own origin", () => {
  assert.equal(twitch.optionalOrigins, null);
  assert.deepEqual([...youtube.optionalOrigins], ["https://www.youtube.com/*"]);
  assert.deepEqual([...kick.optionalOrigins], ["https://kick.com/*"]);
  assert.deepEqual([...sites.sites.map((site) => site.brand)], ["Twitch", "YouTube", "Kick"]);
});

test("isCandidatePage accepts YouTube videos, live streams and premieres", () => {
  for (const path of [
    "/watch?v=jNQXAC9IVRw", "/watch?v=jNQXAC9IVRw&t=30s", "/watch?list=PL1&v=jNQXAC9IVRw",
    "/live/jfKfPfyJRdk", "/@LofiGirl/live", "/@lofigirl/live/"
  ]) {
    assert.equal(sites.isCandidatePage(youtube, `https://www.youtube.com${path}`), true, path);
  }
});

test("isCandidatePage rejects Shorts, embeds and other YouTube pages", () => {
  for (const path of [
    "/", "/watch", "/watch?v=short", "/watch?v=jNQXAC9IVRw1", "/shorts/jNQXAC9IVRw", "/embed/jNQXAC9IVRw",
    "/@LofiGirl", "/@LofiGirl/videos", "/@LofiGirl/streams", "/channel/UCSJ4gkVC6NrvII8umztf0Ow",
    "/live", "/live/abc", "/results?search_query=lofi", "/feed/subscriptions", "/playlist?list=PL1"
  ]) {
    assert.equal(sites.isCandidatePage(youtube, `https://www.youtube.com${path}`), false, path);
  }
});

test("YouTube scope reads the owner of the video in the URL", () => {
  const doc = youTubeDocument("jNQXAC9IVRw", "/@jawed");
  assert.deepEqual({ ...youTubeScopeAt("https://www.youtube.com/watch?v=jNQXAC9IVRw", doc) }, {
    key: `${core.PROFILE_KEY_PREFIX}youtube/@jawed`,
    label: "@jawed"
  });
  const byId = youTubeDocument("jfKfPfyJRdk", "https://www.youtube.com/channel/UCSJ4gkVC6NrvII8umztf0Ow");
  assert.deepEqual({ ...youTubeScopeAt("https://www.youtube.com/live/jfKfPfyJRdk", byId) }, {
    key: `${core.PROFILE_KEY_PREFIX}youtube/channel/UCSJ4gkVC6NrvII8umztf0Ow`,
    label: "UCSJ4gkVC6NrvII8umztf0Ow"
  });
});

test("YouTube live handle URLs share the key of the channel videos", () => {
  const live = youTubeScopeAt("https://www.youtube.com/@LofiGirl/live");
  const video = youTubeScopeAt(
    "https://www.youtube.com/watch?v=jfKfPfyJRdk",
    youTubeDocument("jfKfPfyJRdk", "/@LofiGirl")
  );
  assert.deepEqual({ ...live }, { ...video });
  assert.equal(live.key, `${core.PROFILE_KEY_PREFIX}youtube/@lofigirl`);
});

test("YouTube scope waits while the metadata belongs to another video", () => {
  const stale = youTubeDocument("jNQXAC9IVRw", "/@jawed");
  assert.equal(youTubeScopeAt("https://www.youtube.com/watch?v=jfKfPfyJRdk", stale), null);
  assert.equal(youTubeScopeAt("https://www.youtube.com/watch?v=jNQXAC9IVRw", youTubeDocument("jNQXAC9IVRw")), null);
  for (const href of ["", "/", "/@x", "/channel/abc", "/c/legacy", "/user/legacy", "https://example.com/@jawed", "/@jawed/videos"]) {
    assert.equal(youTubeScopeAt("https://www.youtube.com/watch?v=jNQXAC9IVRw", youTubeDocument("jNQXAC9IVRw", href)), null, href);
  }
  assert.equal(youTubeScopeAt("https://www.youtube.com/shorts/jNQXAC9IVRw", youTubeDocument("jNQXAC9IVRw", "/@jawed")), null);
  assert.equal(youtube.getScope({}), null);
});

test("isCandidatePage accepts Kick live channels and VODs", () => {
  for (const path of [
    "/korekore_ch", "/Some-Streamer/", "/korekore_ch/videos/01a25ae5-98b0-7b5d-8bf7-6a8ac6908ae5"
  ]) {
    assert.equal(sites.isCandidatePage(kick, `https://kick.com${path}`), true, path);
  }
});

test("isCandidatePage rejects Kick directories, clips and legacy video links", () => {
  for (const path of [
    "/", "/browse", "/categories", "/category/just-chatting", "/following", "/search", "/dashboard",
    "/video/01a25ae5-98b0-7b5d-8bf7-6a8ac6908ae5", "/korekore_ch/videos", "/korekore_ch/videos/123",
    "/korekore_ch/clips", "/korekore_ch/about", "/popout/korekore_ch/chat", "/stréamer", "/@streamer"
  ]) {
    assert.equal(sites.isCandidatePage(kick, `https://kick.com${path}`), false, path);
  }
});

test("Kick live and VOD pages of a channel share one key", () => {
  const live = kick.getScope({ location: { pathname: "/KoreKore_ch" } });
  const vod = kick.getScope({ location: { pathname: "/korekore_ch/videos/01a25ae5-98b0-7b5d-8bf7-6a8ac6908ae5" } });
  assert.deepEqual({ ...live }, { key: `${core.PROFILE_KEY_PREFIX}kick/korekore_ch`, label: "korekore_ch" });
  assert.deepEqual({ ...vod }, { ...live });
  assert.equal(kick.getScope({ location: { pathname: "/browse" } }), null);
  assert.equal(kick.getScope({}), null);
});

test("the same channel name keeps separate profiles on each site", () => {
  const keys = [
    scopeAt("/gaules").key,
    kick.getScope({ location: { pathname: "/gaules" } }).key,
    youTubeScopeAt("https://www.youtube.com/@gaules/live").key
  ];
  assert.equal(keys[0], `${LIVE_KEY_PREFIX_ON_MAIN}gaules`);
  assert.equal(new Set(keys).size, keys.length);
});

test("YouTube hides the crop during ads and Kick has no ad markers", () => {
  assert.equal(youtube.adMarkers.markers, "#movie_player.ad-showing");
  assert.deepEqual([...youtube.adMarkers.playerAttributes], ["class"]);
  assert.equal(youtube.audioControls.volume, null);
  assert.equal(kick.adMarkers, null);
  assert.equal(kick.audioControls, null);
});

function loadYouTubeWithPlayer(player) {
  const { sites: loaded } = loadSites({ document: { getElementById: (id) => (id === "movie_player" ? player : null) } });
  return loaded.sites.find((site) => site.id === "youtube");
}

test("YouTube sets the volume through the player and unmutes it", () => {
  const calls = [];
  let muted = true;
  const player = {
    setVolume: (value) => calls.push(["setVolume", value]),
    isMuted: () => muted,
    unMute: () => { calls.push(["unMute"]); muted = false; }
  };
  const site = loadYouTubeWithPlayer(player);
  assert.equal(site.setPageVolume(0.3), true);
  assert.deepEqual(calls, [["setVolume", 30], ["unMute"]]);
  calls.length = 0;
  muted = true;
  assert.equal(site.setPageVolume(0), true);
  assert.deepEqual(calls, [["setVolume", 0]]);
});

test("YouTube reports when the player API is missing and other sites have none", () => {
  assert.equal(loadYouTubeWithPlayer({}).setPageVolume(0.5), false);
  assert.equal(loadYouTubeWithPlayer(null).setPageVolume(0.5), false);
  assert.equal(twitch.setPageVolume, null);
  assert.equal(sites.sites.find((site) => site.id === "kick").setPageVolume, null);
});

test("each site anchors the player button by stable attributes, never by label text", () => {
  const anchors = Object.fromEntries(sites.sites.map((site) => [site.id, site.playerButton]));
  assert.equal(anchors.youtube.bar, "#movie_player .ytp-right-controls-left");
  assert.deepEqual([...anchors.youtube.anchors], ["button.ytp-settings-button"]);
  assert.equal(anchors.youtube.buttonClass, "ytp-button");
  assert.equal(anchors.twitch.bar, ".player-controls__right-control-group");
  assert.deepEqual([...anchors.twitch.anchors], ['button[data-a-target="player-settings-button"]']);
  assert.equal(anchors.kick.bar, null);
  assert.equal(anchors.youtube.container, "#movie_player");
  assert.equal(anchors.twitch.container, '[data-a-target="video-player"], .video-player');
  assert.equal(anchors.kick.container, null);
  assert.deepEqual([...anchors.kick.anchors], [
    'button[data-testid="video-player-clip"]',
    'button[data-testid="video-player-pip"]',
    'button[data-testid="video-player-theatre-mode"]',
    'button[data-testid="video-player-fullscreen"]'
  ]);
  for (const config of Object.values(anchors)) {
    assert.ok(config.anchors.every((selector) => !/aria-label|title|:contains/.test(selector)));
  }
});
