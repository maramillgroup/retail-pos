// Уведомления на заблокированный экран телефона (ADR-0104). Страниц и данных не хранит: программа всегда берёт их с сервера.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let n = {};
  try {
    n = e.data.json();
  } catch {
    // Показать нужно в любом случае: за «тихое» сообщение iPhone отключает уведомления.
  }
  e.waitUntil(
    self.registration.showNotification(n.title || "Магазин", {
      body: n.body || "",
      icon: "./icon-192.png",
      tag: n.id || "many",
      renotify: true,
      data: n,
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const q = new URLSearchParams();
  for (const k of ["id", "event", "title", "object_kind", "object_id"]) if (e.notification.data?.[k]) q.set(k, e.notification.data[k]);
  const hash = `#/open?${q}`;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const page = windows.find((w) => w.url.startsWith(self.registration.scope));
      if (!page) return self.clients.openWindow(`./${hash}`);
      page.postMessage({ open: hash });
      return page.focus();
    }),
  );
});
