(() => {
  if (globalThis.StreamCropSites || !globalThis.StreamCropCore) return;

  const { PROFILE_KEY_PREFIX } = globalThis.StreamCropCore;

  function getPathSegments(pathname = "") {
    return String(pathname).split("/").filter(Boolean);
  }

  function toUrl(url, base) {
    if (url instanceof URL) return url;
    try {
      return new URL(String(url ?? ""), base);
    } catch {
      return null;
    }
  }

  const TWITCH_RESERVED_PATHS = new Set([
    "bits", "browse", "clip", "collections", "communities", "community",
    "creatorcamp", "dashboard", "directory", "downloads", "drops", "embed",
    "event", "following", "friends", "inventory", "jobs", "login", "messages",
    "moderator", "p", "popout", "prime", "products", "search", "settings",
    "signup", "store", "subscriptions", "team", "teams", "turbo", "u",
    "videos", "wallet"
  ]);
  const TWITCH_PLAYER = '[data-a-target="video-player"]';
  const TWITCH_VOD_CHANNEL_LINK = ".channel-info-content a[href]:has(> h1)";
  const vodNavigationByDocument = new WeakMap();

  function getDocumentVodState(doc) {
    let state = vodNavigationByDocument.get(doc);
    if (!state) {
      state = {
        pathname: null,
        lastLink: null,
        lastHref: null,
        staleLink: null,
        staleHref: null,
        pendingVod: null
      };
      vodNavigationByDocument.set(doc, state);
    }
    return state;
  }

  function queryTwitchVodChannelLink(doc) {
    return doc?.querySelector?.(TWITCH_VOD_CHANNEL_LINK) ?? null;
  }

  function getTwitchChannel(pathname) {
    const segments = getPathSegments(pathname);
    if (segments.length !== 1) return null;
    const channel = segments[0].toLowerCase();
    if (TWITCH_RESERVED_PATHS.has(channel) || !/^[a-z0-9_]+$/.test(channel)) return null;
    return channel;
  }

  function isTwitchVodPath(pathname) {
    const segments = getPathSegments(pathname);
    return segments.length === 2 && segments[0] === "videos" && /^\d+$/.test(segments[1]);
  }

  function syncNonVodDocumentState(doc, pathname) {
    if (!doc || typeof doc !== "object") return;
    const state = getDocumentVodState(doc);
    const link = queryTwitchVodChannelLink(doc);
    state.pathname = pathname;
    state.lastLink = link;
    state.lastHref = link?.getAttribute?.("href") ?? null;
    state.staleLink = null;
    state.staleHref = null;
    state.pendingVod = null;
  }

  function getTwitchVodChannel(doc, pathname) {
    const link = queryTwitchVodChannelLink(doc);
    const href = link?.getAttribute?.("href") ?? null;
    if (doc && typeof doc === "object") {
      const state = getDocumentVodState(doc);
      if (state.pendingVod?.pathname === pathname) {
        state.staleLink = state.pendingVod.link;
        state.staleHref = state.pendingVod.href;
        state.pendingVod = null;
      } else if (state.pathname !== null && state.pathname !== pathname) {
        state.staleLink = state.lastLink;
        state.staleHref = state.lastHref;
        state.pendingVod = null;
      }
      state.pathname = pathname;
      state.lastLink = link;
      state.lastHref = href;
      if (state.staleLink) {
        if (link === state.staleLink && href === state.staleHref) return null;
        state.staleLink = null;
        state.staleHref = null;
      }
    }
    if (!href) return null;
    const url = toUrl(href, "https://www.twitch.tv/");
    return url?.hostname === "www.twitch.tv" ? getTwitchChannel(url.pathname) : null;
  }

  globalThis.navigation?.addEventListener?.("navigate", (event) => {
    const doc = globalThis.document;
    const destination = toUrl(event?.destination?.url);
    if (!doc || !destination) return;
    const currentPathname = globalThis.location?.pathname ?? "";
    const state = getDocumentVodState(doc);
    if (isTwitchVodPath(destination.pathname) && currentPathname !== destination.pathname) {
      const link = queryTwitchVodChannelLink(doc);
      state.pendingVod = {
        pathname: destination.pathname,
        link,
        href: link?.getAttribute?.("href") ?? null
      };
    } else {
      state.pendingVod = null;
    }
  });

  globalThis.navigation?.addEventListener?.("navigateerror", () => {
    const doc = globalThis.document;
    if (doc) getDocumentVodState(doc).pendingVod = null;
  });

  const twitch = Object.freeze({
    id: "twitch",
    brand: "Twitch",
    hosts: Object.freeze(["www.twitch.tv"]),
    optionalOrigins: null,
    homeUrl: "https://www.twitch.tv/directory",
    isCandidatePage(url) {
      return Boolean(getTwitchChannel(url.pathname)) || isTwitchVodPath(url.pathname);
    },
    usesDomScope(location = globalThis.location) {
      return isTwitchVodPath(location?.pathname ?? "");
    },
    getScope({ location, document } = globalThis) {
      const pathname = location?.pathname ?? "";
      const liveChannel = getTwitchChannel(pathname);
      if (liveChannel) {
        syncNonVodDocumentState(document, pathname);
        return { key: `${PROFILE_KEY_PREFIX}${liveChannel}`, label: liveChannel };
      }
      if (isTwitchVodPath(pathname)) {
        const channel = getTwitchVodChannel(document, pathname);
        return channel ? { key: `${PROFILE_KEY_PREFIX}${channel}`, label: channel } : null;
      }
      syncNonVodDocumentState(document, pathname);
      return null;
    },
    isSecondaryVideo(video) {
      return Boolean(video.closest(
        ".persistent-player__border--mini, .pbyp-player-instance, #pbyp-player-instance"
      ));
    },
    adMarkers: Object.freeze({
      player: TWITCH_PLAYER,
      markers: '[data-a-target="video-ad-countdown"], [data-a-target="video-ad-label"]'
    }),
    captions: null,
    audioControls: Object.freeze({
      player: `${TWITCH_PLAYER}, .video-player`,
      mute: '[data-a-target="player-mute-unmute-button"]',
      volume: 'input[data-a-target="player-volume-slider"]'
    }),
    setPageVolume: null,
    playerButton: Object.freeze({
      bar: ".player-controls__right-control-group",
      anchors: Object.freeze(['button[data-a-target="player-settings-button"]']),
      buttonClass: null,
      container: `${TWITCH_PLAYER}, .video-player`
    }),
    canAttachToParent() {
      return true;
    }
  });

  const YOUTUBE_PLAYER = "#movie_player";
  const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
  const YOUTUBE_HANDLE = /^@[^/?#\s]{3,100}$/u;
  const YOUTUBE_CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

  function decodeSegment(segment) {
    try {
      return decodeURIComponent(segment);
    } catch {
      return null;
    }
  }

  function getYouTubeHandle(segment) {
    const handle = decodeSegment(segment ?? "");
    return handle && YOUTUBE_HANDLE.test(handle) ? handle : null;
  }

  function getYouTubeVideoId(url) {
    const segments = getPathSegments(url.pathname);
    if (segments.length === 1 && segments[0] === "watch") {
      const id = url.searchParams.get("v");
      return id && YOUTUBE_VIDEO_ID.test(id) ? id : null;
    }
    if (segments.length === 2 && segments[0] === "live" && YOUTUBE_VIDEO_ID.test(segments[1])) {
      return segments[1];
    }
    return null;
  }

  function getYouTubeLiveHandle(url) {
    const segments = getPathSegments(url.pathname);
    return segments.length === 2 && segments[1] === "live" ? getYouTubeHandle(segments[0]) : null;
  }

  function youTubeScope(channel) {
    if (channel.startsWith("@")) {
      return { key: `${PROFILE_KEY_PREFIX}youtube/${channel.toLowerCase()}`, label: channel };
    }
    return { key: `${PROFILE_KEY_PREFIX}youtube/channel/${channel}`, label: channel };
  }

  function getYouTubeOwner(doc, videoId) {
    const metadata = doc?.querySelector?.(`ytd-watch-metadata[video-id="${videoId}"]`);
    const href = metadata?.querySelector?.("ytd-video-owner-renderer a[href]")?.getAttribute?.("href");
    const url = href ? toUrl(href, "https://www.youtube.com/") : null;
    if (url?.hostname !== "www.youtube.com") return null;
    const segments = getPathSegments(url.pathname);
    if (segments.length !== 1 && segments.length !== 2) return null;
    if (segments.length === 2) {
      return segments[0] === "channel" && YOUTUBE_CHANNEL_ID.test(segments[1]) ? segments[1] : null;
    }
    return getYouTubeHandle(segments[0]);
  }

  const youtube = Object.freeze({
    id: "youtube",
    brand: "YouTube",
    hosts: Object.freeze(["www.youtube.com"]),
    optionalOrigins: Object.freeze(["https://www.youtube.com/*"]),
    homeUrl: "https://www.youtube.com/",
    isCandidatePage(url) {
      return Boolean(getYouTubeVideoId(url) || getYouTubeLiveHandle(url));
    },
    usesDomScope(location = globalThis.location) {
      const url = toUrl(location?.href ?? "");
      return Boolean(url && !getYouTubeLiveHandle(url) && getYouTubeVideoId(url));
    },
    getScope({ location, document } = globalThis) {
      const url = toUrl(location?.href ?? "");
      if (!url) return null;
      const liveHandle = getYouTubeLiveHandle(url);
      if (liveHandle) return youTubeScope(liveHandle);
      const videoId = getYouTubeVideoId(url);
      const owner = videoId ? getYouTubeOwner(document, videoId) : null;
      return owner ? youTubeScope(owner) : null;
    },
    isSecondaryVideo(video) {
      return Boolean(video.closest("ytd-miniplayer, ytd-video-preview, #inline-preview-player"));
    },
    adMarkers: Object.freeze({
      player: YOUTUBE_PLAYER,
      markers: `${YOUTUBE_PLAYER}.ad-showing`,
      playerAttributes: Object.freeze(["class"])
    }),
    captions: null,
    audioControls: Object.freeze({
      player: YOUTUBE_PLAYER,
      mute: ".ytp-mute-button",
      volume: null
    }),
    setPageVolume: (volume) => {
      const player = document.getElementById("movie_player");
      if (typeof player?.setVolume !== "function" || typeof player.isMuted !== "function"
        || typeof player.unMute !== "function") return false;
      player.setVolume(Math.round(volume * 100));
      if (volume > 0 && player.isMuted()) player.unMute();
      return true;
    },
    playerButton: Object.freeze({
      bar: `${YOUTUBE_PLAYER} .ytp-right-controls-left`,
      anchors: Object.freeze(["button.ytp-settings-button"]),
      buttonClass: "ytp-button",
      container: YOUTUBE_PLAYER
    }),
    canAttachToParent() {
      return true;
    }
  });

  const KICK_RESERVED_PATHS = new Set([
    "about", "api", "app", "auth", "browse", "categories", "category", "clips", "community-guidelines",
    "dashboard", "dmca-policy", "events", "following", "help", "login", "popout", "privacy-policy",
    "search", "settings", "signup", "subscriptions", "terms-of-service", "transactions", "video", "videos"
  ]);

  function getKickChannel(segment) {
    const channel = String(segment ?? "").toLowerCase();
    if (KICK_RESERVED_PATHS.has(channel) || !/^[a-z0-9_-]+$/.test(channel)) return null;
    return channel;
  }

  function getKickPageChannel(pathname) {
    const segments = getPathSegments(pathname);
    if (segments.length === 1) return getKickChannel(segments[0]);
    const isVod = segments.length === 3
      && segments[1] === "videos"
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segments[2]);
    return isVod ? getKickChannel(segments[0]) : null;
  }

  const kick = Object.freeze({
    id: "kick",
    brand: "Kick",
    hosts: Object.freeze(["kick.com"]),
    optionalOrigins: Object.freeze(["https://kick.com/*"]),
    homeUrl: "https://kick.com/browse",
    isCandidatePage(url) {
      return Boolean(getKickPageChannel(url.pathname));
    },
    usesDomScope() {
      return false;
    },
    getScope({ location } = globalThis) {
      const channel = getKickPageChannel(location?.pathname ?? "");
      return channel ? { key: `${PROFILE_KEY_PREFIX}kick/${channel}`, label: channel } : null;
    },
    isSecondaryVideo() {
      return false;
    },
    adMarkers: null,
    captions: '[aria-live="polite"][data-caption-source]',
    audioControls: null,
    setPageVolume: null,
    playerButton: Object.freeze({
      bar: null,
      anchors: Object.freeze([
        'button[data-testid="video-player-clip"]',
        'button[data-testid="video-player-pip"]',
        'button[data-testid="video-player-theatre-mode"]',
        'button[data-testid="video-player-fullscreen"]'
      ]),
      styleAnchors: Object.freeze([
        'button[data-testid="video-player-pip"][data-icon-only="true"]',
        'button[data-testid="video-player-theatre-mode"][data-icon-only="true"]',
        'button[data-slot="button"][data-icon-only="true"]'
      ]),
      visualAttributes: Object.freeze(["data-slot", "data-variant", "data-size", "data-icon-only"]),
      buttonClass: null,
      container: null
    }),
    canAttachToParent() {
      return true;
    }
  });

  const UNKNOWN_SITE = Object.freeze({
    id: null,
    brand: null,
    hosts: Object.freeze([]),
    optionalOrigins: null,
    homeUrl: null,
    isCandidatePage: () => false,
    usesDomScope: () => false,
    getScope: () => null,
    isSecondaryVideo: () => false,
    adMarkers: null,
    captions: null,
    audioControls: null,
    setPageVolume: null,
    playerButton: null,
    canAttachToParent: () => false
  });

  const sites = Object.freeze([twitch, youtube, kick]);

  function matchSite(url) {
    const parsed = toUrl(url);
    if (parsed?.protocol !== "https:") return null;
    return sites.find((site) => site.hosts.includes(parsed.hostname)) ?? null;
  }

  function isCandidatePage(site, url) {
    const parsed = toUrl(url);
    return Boolean(site && parsed && matchSite(parsed) === site && site.isCandidatePage(parsed));
  }

  function getCurrentSite() {
    return matchSite(globalThis.location?.href) ?? UNKNOWN_SITE;
  }

  globalThis.StreamCropSites = Object.freeze({
    sites,
    matchSite,
    isCandidatePage,
    getCurrentSite
  });
})();
