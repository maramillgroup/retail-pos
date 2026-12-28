// Самопроверка RETAIL_SELFTEST=notify-behind (замечание 1202): окно открыто всё время, скрипт проверки открывает поверх
// другую программу. Пока работают в нашей, система уведомление не показывает; в другой — показывает. Сразу после запуска
// окно машины сборки бывает не впереди — поэтому «показано» считается только после «работают в программе».
if (window.top === window)
  window.addEventListener("load", () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const log = (msg) => invoke("selftest_log", { msg });
    let n = 0;
    let front = false;
    const timer = setInterval(async () => {
      n += 1;
      try {
        const r = await invoke("os_notify", { title: `За окном ${n}`, body: "Системное уведомление" });
        log(`за окном: ${r}, окно: ${document.visibilityState}`);
        if (r === "window_open") front = true;
        else if (front) {
          log("за окном: другая программа впереди, уведомление показано");
          clearInterval(timer);
        }
      } catch (e) {
        log(`за окном: ошибка ${e}`);
      }
    }, 2000);
  });
