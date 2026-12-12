// Adapted from Paramount Quality+ (ISC). See NOTICE.md.
(() => {
  'use strict';
  const { setConfig } = window.__PMR_QUALITY_MODULES__;

  function initConfigListener() {
    const key = 'pmrQualityPendingQualityConfig';
    let ready;
    const configured = new Promise(resolve => { ready = resolve; });
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        sessionStorage.removeItem(key);
        const pending = JSON.parse(raw);
        if (pending && typeof pending === 'object' && !pending.recovering) setConfig(pending);
      }
    } catch { /* Session storage is optional. */ }

    window.addEventListener('message', event => {
      if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'PMR_QUALITY_CONFIG') return;
      const value = event.data.payload;
      if (!value || typeof value !== 'object') return;
      setConfig({ ...value, recovering: value.recovering && event.data.path === location.pathname });
      ready();
      if (window.__PMR_QUALITY_ENGINE__) window.postMessage({ type: 'PMR_QUALITY_READY' }, location.origin);
    });

    // A missing extension bridge must never hold up the player's first fetch.
    setTimeout(ready, 500);
    return configured;
  }

  Object.assign(window.__PMR_QUALITY_MODULES__, { initConfigListener });
})();
