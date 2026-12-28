// Старый браузер (до Safari 16 и Chrome 105) программу не откроет: вместо пустой страницы — что сделать (замечание 896).
// Обычный сценарий без новых возможностей языка: его читает любой браузер. Программа, если всё же откроется, заменит текст.
(function () {
  if (window.CSS && CSS.supports && CSS.supports("width", "1cqi")) return;
  var root = document.getElementById("root");
  if (!root) return;
  var boot = document.getElementById("boot");
  if (boot) boot.parentNode.removeChild(boot);
  root.innerHTML =
    '<div style="padding:64px 24px;font:17px/1.5 sans-serif;text-align:center">' +
    "<b>Обновите браузер</b><br>На iPhone нужна iOS 16 или новее, на Android — Chrome 105 или новее." +
    '<br><br><b lang="kk">Браузерді жаңартыңыз</b><br><span lang="kk">iPhone-да iOS 16 не одан жаңа, Android-та Chrome 105 не одан жаңа керек.</span></div>';
})();
