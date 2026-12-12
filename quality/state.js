// Adapted from Paramount Quality+ (ISC). See NOTICE.md.
(() => {
  'use strict';
  // Chrome runs these files in manifest order. index.js removes the shared exports after startup.
  function normalizeConfig(value = {}) {
    const source = value && typeof value === 'object' ? value : {};
    const forcedHeight = Number.parseInt(source.forcedHeight, 10);
    const forcedBandwidth = Number(source.forcedBandwidth);
    return {
      forceMax: source.forceMax === true,
      forcedHeight: Number.isFinite(forcedHeight) && forcedHeight > 0 ? forcedHeight : null,
      forcedBandwidth: Number.isFinite(forcedBandwidth) && forcedBandwidth > 0 ? forcedBandwidth : null
    };
  }

  const auto = normalizeConfig();
  let config = auto;
  let recoveryPath = null;

  let availableRepresentations = [];
  let streamKey = null;

  function getConfig() {
    return recoveryPath === location.pathname ? auto : config;
  }

  function setConfig(newConfig) {
    config = normalizeConfig(newConfig);
    recoveryPath = newConfig.recovering === true ? location.pathname : null;
  }

  function getRepresentations() {
    return availableRepresentations;
  }

  function setRepresentations(reps, key) {
    availableRepresentations = reps;
    streamKey = key;
  }

  function getStreamKey() {
    return streamKey;
  }

  window.__PMR_QUALITY_MODULES__ = { getConfig, setConfig, getRepresentations, setRepresentations, getStreamKey };
})();
