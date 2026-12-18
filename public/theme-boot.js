(function () {
  try {
    var BOOT = {
      orange:    { l: ['#f6f1ef', '#23201d', '#fefcfa', '#eee9e6'], d: ['#161310', '#e1dfde', '#1f1c19', '#100d0b'] },
      emerald:   { l: ['#eff4f1', '#1e221f', '#fbfdfc', '#e7ece9'], d: ['#101512', '#dde0df', '#191e1b', '#0b0f0d'] },
      sky:       { l: ['#eff3f6', '#1d2124', '#fafdfe', '#e6ebef'], d: ['#0f1418', '#dde0e2', '#181d21', '#0a0e11'] },
      violet:    { l: ['#f2f2f6', '#202024', '#fcfcff', '#eaeaef'], d: ['#131318', '#dfdfe3', '#1c1c21', '#0e0d12'] },
      rose:      { l: ['#f6f1f1', '#241f20', '#fffbfc', '#efe9e9'], d: ['#181212', '#e2dedf', '#211b1b', '#110c0d'] },
      slate:     { l: ['#eff3f6', '#1e2124', '#fbfdff', '#e7ebef'], d: ['#111417', '#dee0e2', '#1a1d20', '#0b0e11'] },
      gold:      { l: ['#f5f2eb', '#23201a', '#fefcf8', '#edeae2'], d: ['#15130e', '#e1dfdc', '#1e1c17', '#0f0e09'] },
      trueblack: { l: ['#f1f2f4', '#1f2122', '#fcfcfd', '#e9ebed'], d: ['#070709', '#dfe0e0', '#121216', '#030304'] },
      warm:      { l: ['#f8f1e9', '#251f18', '#fffcf8', '#f1e9e0'], d: ['#17130d', '#e2dfdb', '#201c16', '#110d08'] },
      nord:      { l: ['#e7eef5', '#1b2127', '#f7fbfe', '#dde6ed'], d: ['#202a32', '#dbe0e5', '#2a343d', '#1a2229'] },
      sepia:     { l: ['#f7ebe0', '#291e15', '#fdf6f0', '#efe0d4'], d: ['#19120b', '#e4deda', '#231b14', '#130c07'] },
    };

    var html = document.documentElement;
    var theme = localStorage.getItem('vk_theme') || 'orange';
    var dark = localStorage.getItem('vk_dark') === 'true';
    var entry = BOOT[theme] || BOOT.orange;
    var palette = dark ? entry.d : entry.l;

    if (theme && theme !== 'orange') {
      html.setAttribute('data-theme', theme);
    }
    if (dark) {
      html.setAttribute('data-dark', 'true');
    }
    html.style.colorScheme = dark ? 'dark' : 'light';
    html.style.setProperty('--background', palette[0]);
    html.style.setProperty('--foreground', palette[1]);
    html.style.setProperty('--card', palette[2]);
    html.style.setProperty('--card-foreground', palette[1]);
    html.style.setProperty('--sidebar', palette[3]);
    html.style.setProperty('--sidebar-foreground', palette[1]);
  } catch (_e) {
    // Ignore storage access restrictions
  }
})();

/*
 * === LEGACY theme-boot.js BACKUP (backup/pre-theme-redesign @ 1114535) ===
 * (function () {
 *   try {
 *     var html = document.documentElement;
 *     var theme = localStorage.getItem('vk_theme');
 *     var dark = localStorage.getItem('vk_dark') === 'true';
 *     if (theme && theme !== 'orange') {
 *       html.setAttribute('data-theme', theme);
 *     }
 *     if (dark) {
 *       html.setAttribute('data-dark', 'true');
 *       html.style.setProperty('--background', theme === 'trueblack' ? '#000000' : '#0b1120');
 *       html.style.setProperty('--foreground', '#f1f5f9');
 *       html.style.setProperty('--card', theme === 'trueblack' ? '#0c0c0e' : '#111827');
 *       html.style.setProperty('--card-foreground', '#f1f5f9');
 *       html.style.setProperty('--sidebar', theme === 'trueblack' ? '#000000' : '#060a14');
 *     }
 *   } catch (_e) {}
 * })();
 */
