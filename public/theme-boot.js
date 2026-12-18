(function () {
  try {
    var html = document.documentElement;
    var theme = localStorage.getItem('vk_theme');
    var dark = localStorage.getItem('vk_dark');
    if (theme && theme !== 'orange') {
      html.setAttribute('data-theme', theme);
    }
    if (dark === 'true') {
      html.setAttribute('data-dark', 'true');
    }
  } catch (_e) {
    // Ignore storage access restrictions
  }
})();
