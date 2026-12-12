(() => {
  'use strict';
  const { getConfig, getStreamKey, setConfig, deriveStreamKey } = window.__PMR_QUALITY_MODULES__;

  function createRecoveryController() {
    let applied = null;

    function markApplied(config, sequence) {
      const stream = getStreamKey();
      if (applied?.stream === stream && applied.config === config) return;
      applied = { config, path: location.pathname, stream, sequence, failures: 0 };
    }

    function observeSegment(request, status, sequence) {
      if (!applied || request.kind !== 'segment' || request.excluded || sequence < applied.sequence ||
          !applied.stream || applied.stream === request.url.origin || deriveStreamKey(request.url) !== applied.stream) return;
      if (status >= 200 && status < 300) {
        applied.sequence = sequence;
        applied.failures = 0;
        return;
      }
      if (![400, 403, 404, 410, 416].includes(status)) return;
      applied.failures++;
      if (applied.failures < 2) return;
      const players = Array.from(document.querySelectorAll('video')).filter(video =>
        !video.ended && !video.paused && (video.currentSrc || video.src) &&
        video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA);
      if (players.length === 1) requestRecovery(players[0]);
    }

    function requestRecovery(video) {
      if (!applied || applied.path !== location.pathname || applied.stream !== getStreamKey() ||
          !video?.isConnected || !(video.currentSrc || video.src)) return;
      const config = getConfig();
      if (config.forceMax !== applied.config.forceMax || config.forcedHeight !== applied.config.forcedHeight ||
          config.forcedBandwidth !== applied.config.forcedBandwidth) return;

      const area = video.clientWidth * video.clientHeight;
      for (const other of document.querySelectorAll('video')) {
        if (other !== video && !other.paused && !other.ended && !other.error &&
            other.clientWidth * other.clientHeight >= area) return;
      }
      applied = null;
      setConfig({ ...config, recovering: true });
      window.postMessage({
        type: 'PMR_QUALITY_ORIGINAL_STREAM_RECOVERY', payload: { config, path: location.pathname }
      }, location.origin);
    }

    return { markApplied, observeSegment, requestRecovery, reset() { applied = null; } };
  }

  Object.assign(window.__PMR_QUALITY_MODULES__, { createRecoveryController });
})();
