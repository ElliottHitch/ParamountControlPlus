(() => {
  const PENDING_CONFIG_KEY = "pmrQualityPendingQualityConfig";
  const RECOVERY_KEY = "pmrQualityOriginalStreamRecovery";
  const DEFAULTS = { qualityMode: "auto", preferredHeight: null, preferredBandwidth: null };
  let settings = { ...DEFAULTS };
  let qualities = [];
  let sample = {};
  let measuredBitrate = null;
  let observationSequence = 0;
  let path = location.pathname;
  let recovering = false;
  let recoveryBlocked = false;
  let injectionError = false;
  let policy = null;
  let lastChangedConfig = null;

  const startupTimer = setTimeout(() => { injectionError = true; }, 3000);

  function positiveNumber(value) {
    if (typeof value !== "number" && typeof value !== "string") return null;
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
  }

  function normalizeSettings(value) {
    return {
      qualityMode: ["auto", "max", "manual"].includes(value.qualityMode) ? value.qualityMode : "auto",
      preferredHeight: positiveNumber(value.preferredHeight),
      preferredBandwidth: positiveNumber(value.preferredBandwidth)
    };
  }

  function getConfig() {
    const manual = settings.qualityMode === "manual";
    return {
      forceMax: settings.qualityMode === "max",
      forcedHeight: manual ? settings.preferredHeight : null,
      forcedBandwidth: manual ? settings.preferredBandwidth : null,
      recovering
    };
  }

  function matchesPreference(config) {
    const desired = getConfig();
    return config && config.forceMax === desired.forceMax && config.forcedHeight === desired.forcedHeight &&
      config.forcedBandwidth === desired.forcedBandwidth;
  }

  function applyConfig() {
    const payload = getConfig();
    try {
      // XHR response getters are synchronous. Seed the next page until storage resolves.
      if (recovering) sessionStorage.removeItem(PENDING_CONFIG_KEY);
      else sessionStorage.setItem(PENDING_CONFIG_KEY, JSON.stringify(payload));
    } catch { /* The current document still receives its settings. */ }
    window.postMessage({ type: "PMR_QUALITY_CONFIG", payload, path }, location.origin);
  }

  function clearRecovery() {
    recovering = false;
    recoveryBlocked = false;
    try { sessionStorage.removeItem(RECOVERY_KEY); } catch { /* Storage can be disabled. */ }
  }

  async function pageFingerprint(url) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function storeRecovery(page, preference) {
    sessionStorage.setItem(RECOVERY_KEY, JSON.stringify({ page, preference }));
  }

  async function restoreRecovery() {
    const url = location.href;
    const savedPath = path;
    try {
      const stored = JSON.parse(sessionStorage.getItem(RECOVERY_KEY));
      if (stored === null) return;
      const page = await pageFingerprint(location.origin + savedPath);
      const preference = JSON.stringify(settings);
      const samePage = stored.page === page || stored.url === url ||
        (stored.page && stored.page === await pageFingerprint(url));
      if (savedPath !== location.pathname) return;
      if (stored === 1 || (samePage && stored.preference === preference)) {
        recovering = true;
        if (stored.page !== page) storeRecovery(page, preference);
      } else clearRecovery();
    } catch {
      if (!recovering) clearRecovery();
    }
  }

  async function recoverPlayback(config) {
    if (recovering || settings.qualityMode === "auto" ||
        !matchesPreference(lastChangedConfig) || !matchesPreference(config)) return;
    const savedPath = path;
    const savedSettings = settings;
    recovering = true;
    applyConfig();
    try {
      const page = await pageFingerprint(location.origin + savedPath);
      if (savedPath !== location.pathname || !recovering || settings !== savedSettings) return;
      storeRecovery(page, JSON.stringify(savedSettings));
      location.reload();
    } catch {
      recoveryBlocked = true;
    }
  }

  function resetStream(minimumSequence = 0) {
    qualities = [];
    sample = {};
    measuredBitrate = null;
    observationSequence = minimumSequence;
    policy = null;
    lastChangedConfig = null;
  }

  function updatePage() {
    if (path === location.pathname) return;
    path = location.pathname;
    resetStream();
    if (recovering) {
      clearRecovery();
      applyConfig();
    }
  }
  window.navigation?.addEventListener("currententrychange", updatePage);

  function normalizeQualities(payload) {
    if (!Array.isArray(payload)) return [];
    const unique = new Map();
    for (const quality of payload) {
      const height = positiveNumber(quality?.height);
      const bandwidth = positiveNumber(quality?.bandwidth);
      if (height && bandwidth) unique.set(`${height}:${bandwidth}`, { height, bandwidth });
    }
    return [...unique.values()].sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth).slice(0, 100);
  }

  function getVideo() {
    return Array.from(document.querySelectorAll("video"))
      .filter((item) => !item.ended && !item.error && item.readyState >= 2 && item.videoHeight > 0)
      .sort((a, b) => Number(a.paused) - Number(b.paused) ||
        b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight || b.videoHeight - a.videoHeight)[0];
  }

  function getSnapshot() {
    const video = getVideo();
    const decodedHeight = video?.videoHeight || null;
    const matches = qualities.filter((quality) => quality.height === decodedHeight);
    const source = video && (video.currentSrc || video.src);
    const freshSample = (!sample.source || source === sample.source) &&
      (video?.paused || Date.now() - (sample.timestamp || 0) < 45000);
    let bitrate = freshSample ? positiveNumber(sample.bitrate) : null;
    let bitrateSource = bitrate ? sample.bitrateSource || "stream" : null;
    const sampleHeight = Number.parseInt(sample.resolution, 10);
    if (decodedHeight && Number.isFinite(sampleHeight) && sampleHeight !== decodedHeight) {
      bitrate = null;
      bitrateSource = null;
    }
    if (!bitrate) {
      const bandwidths = [...new Set(matches.map((quality) => quality.bandwidth))];
      if (bandwidths.length === 1) {
        bitrate = bandwidths[0] / 1000;
        bitrateSource = "manifest";
      }
    }
    const sameVideo = measuredBitrate && video &&
      (!measuredBitrate.sourceUrl || measuredBitrate.sourceUrl === (video.currentSrc || video.src));
    const freshMeasurement = sameVideo &&
      (video.paused || Date.now() - measuredBitrate.timestamp < 45000);
    if (!bitrate && freshMeasurement) {
      bitrate = measuredBitrate.bitrate;
      bitrateSource = measuredBitrate.includesAudio ? "media-audio-estimate" : "media-estimate";
    }
    return {
      qualities,
      resolution: decodedHeight ? `${decodedHeight}p` : (freshSample && sample.resolution) || null,
      bitrate,
      bitrateSource,
      estimated: !decodedHeight && freshSample && Boolean(sample.isEstimated),
      decoded: Boolean(decodedHeight),
      playbackDetected: Boolean(video),
      recovering,
      recoveryBlocked,
      policy: { reason: !policy ? "waiting" : matchesPreference(policy.config) ? policy.reason : "reload" },
      injectionError
    };
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin || !event.data) return;
    const { type, payload } = event.data;
    if (typeof type !== "string" || !type.startsWith("PMR_QUALITY_")) return;
    updatePage();
    if (type === "PMR_QUALITY_READY") {
      injectionError = false;
      clearTimeout(startupTimer);
    } else if (type === "PMR_QUALITY_STREAM_RESET") {
      resetStream(Number.isSafeInteger(payload?.observationSequence) ? payload.observationSequence : 0);
    } else if (type === "PMR_QUALITY_MANIFEST_DATA") {
      qualities = normalizeQualities(payload);
    } else if (type === "PMR_QUALITY_POLICY_DATA") {
      if (payload?.config && ["auto", "unsupported", "partial", "selected", "malformed"].includes(payload.reason)) {
        policy = { config: payload.config, reason: payload.reason };
        if (payload.changed === true) lastChangedConfig = payload.config;
      }
    } else if (type === "PMR_QUALITY_MEASURED_BITRATE") {
      if (!payload || !positiveNumber(payload.bitrate) || !positiveNumber(payload.timestamp)) return;
      measuredBitrate = { bitrate: positiveNumber(payload.bitrate),
        timestamp: positiveNumber(payload.timestamp), includesAudio: Boolean(payload.includesAudio),
        sourceUrl: typeof payload.sourceUrl === "string" ? payload.sourceUrl : null };
    } else if (type === "PMR_QUALITY_DATA" || type === "PMR_QUALITY_ACTIVE_QUALITY") {
      if (!payload || typeof payload !== "object") return;
      if (Number.isFinite(payload.observationSequence)) {
        if (payload.observationSequence < observationSequence) return;
        observationSequence = payload.observationSequence;
      }
      const video = getVideo();
      sample = { source: video && (video.currentSrc || video.src),
        resolution: typeof payload.resolution === "string" && /^\d{1,5}p$/.test(payload.resolution) ? payload.resolution : null,
        bitrate: positiveNumber(payload.bitrate), isEstimated: Boolean(payload.isEstimated),
        timestamp: positiveNumber(payload.timestamp) || Date.now(),
        bitrateSource: payload.bitrateSource === "manifest" ? "manifest" : "stream" };
    } else if (type === "PMR_QUALITY_ORIGINAL_STREAM_RECOVERY") {
      void initialized.then(() => {
        if (payload?.path === location.pathname) return recoverPlayback(payload.config);
      });
    }
  });

  const initialized = chrome.storage.local.get(DEFAULTS).catch(() => DEFAULTS).then(async saved => {
    settings = normalizeSettings(saved);
    await restoreRecovery();
    applyConfig();
  });

  function updateSettings(next) {
    const normalized = normalizeSettings(next);
    if (JSON.stringify(normalized) === JSON.stringify(settings)) return;
    settings = normalized;
    clearRecovery();
    applyConfig();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !Object.keys(DEFAULTS).some(key => key in changes)) return;
    void initialized.then(() => {
      const next = { ...settings };
      for (const key of Object.keys(DEFAULTS)) {
        if (key in changes) next[key] = changes[key].newValue ?? DEFAULTS[key];
      }
      updateSettings(next);
    });
  });

  chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (!["PMR_GET_STATE", "PMR_APPLY_QUALITY", "PMR_RELOAD_PLAYER"].includes(request?.type)) return;
    void initialized.then(() => {
      updatePage();
      if (request.type === "PMR_GET_STATE") {
        respond(getSnapshot());
        return;
      }
      if (request.type === "PMR_APPLY_QUALITY") updateSettings(request.settings || DEFAULTS);
      const reload = request.type === "PMR_RELOAD_PLAYER" || Boolean(getVideo() || qualities.length || lastChangedConfig);
      respond({ reloading: reload });
      if (reload) location.reload();
    });
    return true;
  });
})();
