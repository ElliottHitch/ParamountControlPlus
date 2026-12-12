// Adapted from Paramount Quality+ (ISC). See NOTICE.md.
// Google serves complete programs through this otherwise ad-associated host.
// The hostname alone cannot distinguish these manifests from advertisements.
(() => {
  'use strict';
  function isProgramManifest(url) {
    return url.protocol === 'https:' && url.hostname === 'pubads.g.doubleclick.net' &&
      /^\/ondemand\/(?:hls|dash)\/content\/[^/]+\/vid\/[^/]+\/[a-z0-9_-]+\/streams\/[^/]+\/(?:[^/]+\/)*(?:[^/]+\.(?:m3u8|mpd))$/i.test(url.pathname);
  }

  const DAI_VARIANT_PATTERN = /\/variant\/([^/]+)\/bandwidth\/(\d+)\.m3u8/i;

  const EXCLUDED_PATH_MARKERS = [
    '/audio/', '_audio_', '_aac_', '/subtitles/', '/subtitle/', '.vtt',
    '/thumbnails/', '/thumbnail/', '/thumb', '.jpg', '.jpeg', '.png',
    '/measurements/', '/measurement/'
  ];

  const AD_PATH_MARKERS = [
    'doubleclick', 'googlevideo', '/video_ads/', '/ads/', '/ad/', '_ads_', '_ad_',
    '/dai/', '_dai_', 'dclk'
  ];

  function isAdReference(value) {
    const lower = String(value || '').split(/[?#]/, 1)[0].toLowerCase();
    return AD_PATH_MARKERS.some(marker => lower.includes(marker));
  }

  function isExcludedReference(value) {
    const lower = String(value || '').toLowerCase();
    return EXCLUDED_PATH_MARKERS.some(marker => lower.includes(marker));
  }

  function toUrl(value, base = window.location.origin) {
    try {
      return new URL(value, base);
    } catch {
      return null;
    }
  }

  function getHlsTier(value) {
    const urlObj = value instanceof URL ? value : toUrl(value);
    const pathname = urlObj?.pathname || String(value || '').split(/[?#]/, 1)[0];
    const match = pathname.match(/manifest(?:_video)?_(\d+)(?:[_/.]|$)/i) ||
      pathname.match(/video[_/](\d+)[_/]/i);
    return match?.[1] || null;
  }

  function parseCmcd(url) {
    const urlObj = url instanceof URL ? url : toUrl(url);
    const raw = urlObj?.searchParams.get('CMCD');
    if (!raw) return {};

    return Object.fromEntries(raw.split(',').map(pair => {
      const separator = pair.indexOf('=');
      return separator === -1
        ? [pair, true]
        : [pair.slice(0, separator), pair.slice(separator + 1).replace(/^"|"$/g, '')];
    }));
  }

  function classifyMediaRequest(url) {
    const urlObj = url instanceof URL ? url : toUrl(url);
    if (!urlObj) return { kind: 'unknown', excluded: true, isAd: false, url: null };

    const cmcd = parseCmcd(urlObj);
    const isAudio = cmcd.ot === 'a' || isExcludedReference(urlObj.pathname);
    const isDaiPlaylist = DAI_VARIANT_PATTERN.test(urlObj.pathname);
    const isAd = !isDaiPlaylist && !isProgramManifest(urlObj) && isAdReference(urlObj.hostname + urlObj.pathname);
    const isManifest = /\.(?:mpd|m3u8)$/i.test(urlObj.pathname);
    const isSegment = /\.(?:m4s|m4v|mp4|ts)$/i.test(urlObj.pathname);
    // Stitched Google DAI segments can contain ads, so omit them from telemetry.
    const isGoogleDaiMedia = urlObj.hostname.toLowerCase() === 'dai.google.com' && isSegment;
    const filename = urlObj.pathname.slice(urlObj.pathname.lastIndexOf('/') + 1);
    const isInitialization = /(?:^|[_-])init(?:[_-][^.]*)?\.(?:m4s|m4v|mp4)$/i.test(filename);

    return {
      url: urlObj,
      cmcd,
      kind: isManifest ? 'manifest' : (isSegment ? 'segment' : 'unknown'),
      excluded: isAudio || isAd || isGoogleDaiMedia,
      isAd,
      isAudio,
      isInitialization
    };
  }

  function deriveStreamKey(url) {
    const urlObj = url instanceof URL ? url : toUrl(url);
    if (!urlObj) return null;

    const path = urlObj.pathname;
    const dai = path.match(/\/event\/([^/]+)\/stream\/([^/]+)/i);
    if (dai) return `${urlObj.origin}/event/${dai[1]}/stream/${dai[2]}`;

    const liveDash = path.match(/\/out\/v1\/([^/]+)/i);
    if (liveDash) return `${urlObj.origin}/out/v1/${liveDash[1]}`;

    const contentId = path.match(/\/vid\/([^/]+)/i);
    if (contentId) return `${urlObj.origin}/vid/${contentId[1]}`;

    const vodRoot = path.match(/^(.*?_cenc_precon_dash)\//i);
    if (vodRoot) return `${urlObj.origin}${vodRoot[1]}`;

    const directory = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    return `${urlObj.origin}${directory}`;
  }

  function resolveVariantUrl(variantUrl, manifestUrl) {
    if (!variantUrl) return null;
    return toUrl(variantUrl, manifestUrl || window.location.href)?.toString() || variantUrl;
  }

  Object.assign(window.__PMR_QUALITY_MODULES__, {
    isAdReference, getHlsTier, classifyMediaRequest, deriveStreamKey, resolveVariantUrl
  });
})();
