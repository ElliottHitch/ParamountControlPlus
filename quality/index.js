// Adapted from Paramount Quality+ (ISC). See NOTICE.md.
(() => {
  const { initConfigListener, initNetworkHooks } = window.__PMR_QUALITY_MODULES__;
  delete window.__PMR_QUALITY_MODULES__;
  if (window.__PMR_QUALITY_ENGINE__) return;

  const configured = initConfigListener();
  initNetworkHooks(configured);
  window.__PMR_QUALITY_ENGINE__ = true;
})();
