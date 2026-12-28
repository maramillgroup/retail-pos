// Самопроверка RETAIL_SELFTEST=icon и icon-clear: значок программы — красный квадрат, затем снова общий (ADR-0089, п. 8;
// infra/macos/check-icon.sh, infra/desktop/check-icon-windows.ps1).
if (window.top === window)
  window.addEventListener("load", () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const log = (msg) => invoke("selftest_log", { msg });
    const file = async () => {
      if (__CLEAR__) return new Uint8Array();
      const c = document.createElement("canvas");
      c.width = c.height = 256;
      const g = c.getContext("2d");
      g.fillStyle = "#d00";
      g.fillRect(0, 0, 256, 256);
      const png = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, "image/png"))).arrayBuffer());
      if (navigator.platform.startsWith("Mac")) return png;
      const head = new DataView(new ArrayBuffer(22));
      [[2, 1], [4, 1], [10, 1], [12, 32]].forEach(([at, n]) => head.setUint16(at, n, true));
      head.setUint32(14, png.length, true);
      head.setUint32(18, 22, true);
      return new Uint8Array([...new Uint8Array(head.buffer), ...png]);
    };
    setTimeout(async () => {
      try {
        await invoke("app_icon", await file());
        log("значок: готово");
      } catch (e) {
        log(`значок: ошибка ${e}`);
      }
    }, 2000);
  });
