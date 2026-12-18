(function () {
  try {
    var html = document.documentElement;
    var theme = localStorage.getItem('vk_theme');
    var dark = localStorage.getItem('vk_dark') === 'true';
    if (theme && theme !== 'orange') {
      html.setAttribute('data-theme', theme);
    }
    if (dark) {
      html.setAttribute('data-dark', 'true');
      html.style.setProperty('--background', theme === 'trueblack' ? '#000000' : '#0b1120');
      html.style.setProperty('--foreground', '#f1f5f9');
      html.style.setProperty('--card', theme === 'trueblack' ? '#0c0c0e' : '#111827');
      html.style.setProperty('--card-foreground', '#f1f5f9');
      html.style.setProperty('--sidebar', theme === 'trueblack' ? '#000000' : '#060a14');
    }
  } catch (_e) {
    // Ignore storage access restrictions
  }
})();
