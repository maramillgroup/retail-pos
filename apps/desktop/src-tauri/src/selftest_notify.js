// Самопроверка RETAIL_SELFTEST=notify: окно сворачивает программа (main.rs), отсюда — показ уведомлений и часы окна.
if (window.top === window)
  window.addEventListener("load", () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const log = (msg) => invoke("selftest_log", { msg });
    const start = Date.now();
    const at = () => Math.round((Date.now() - start) / 1000);
    let last = 0;
    let gap = 0;
    // Каркас спрашивает сервер раз в 20 с тем же таймером: в свёрнутом окне он не должен отставать.
    setInterval(() => {
      gap = Math.max(gap, Date.now() - last);
      last = Date.now();
    }, 1000);
    last = Date.now();
    setInterval(() => log(`часы ${at()} с, самый долгий перерыв ${gap} мс`), 10000);
    const show = async (n) => {
      try {
        const r = await invoke("os_notify", { title: `Проверка ${n}`, body: "Системное уведомление" });
        log(`показ ${n}: ${r}`);
      } catch (e) {
        log(`показ ${n}: ошибка ${e}`);
      }
      setTimeout(async () => log(`в центре уведомлений: ${await invoke("os_notify_delivered")}`), 2000);
    };
    // Нажали на уведомление — окно вернулось.
    document.addEventListener("visibilitychange", () => log(`окно: ${document.visibilityState}`));
    setTimeout(async () => log(`разрешение: ${await invoke("os_notify_allowed")}`), 1000);
    setTimeout(() => show(1), 8000);
    setTimeout(() => show(2), 25000);
  });
