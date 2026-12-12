(() => {
  let hideMenu = true;
  let changed = false;

  function updateMenu() {
    document.documentElement?.toggleAttribute("data-pmr-hide-menu", hideMenu);
  }

  if (!document.documentElement) {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return;
      observer.disconnect();
      updateMenu();
    });
    observer.observe(document, { childList: true });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.removeMenu) return;
    changed = true;
    hideMenu = changes.removeMenu.newValue !== false;
    updateMenu();
  });
  chrome.storage.local.get({ removeMenu: true }).then(({ removeMenu }) => {
    if (!changed) hideMenu = removeMenu !== false;
    updateMenu();
  }, updateMenu);
})();
