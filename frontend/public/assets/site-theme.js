// Тема витрины до первой отрисовки, только на /site: чат и кабинет следуют системе (см. src/site/theme.ts).
// Отдельный файл, а не встроенный скрипт: CSP сервиса (backend/app.py) запрещает встроенные скрипты.
try {
  var p = location.pathname;
  if (p === '/site' || p.indexOf('/site/') === 0) {
    var t = localStorage.getItem('energytool.site.theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  }
} catch (e) {}
