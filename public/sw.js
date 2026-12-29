// Notifications only. Mail is never cached on the device.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

self.addEventListener("push", (event) => {
  let notice = { title: "New mail", body: "", url: "/", tag: "mail" };
  try {
    notice = { ...notice, ...event.data.json() };
  } catch {}
  event.waitUntil(
    Promise.all([
      // Always shown, also while the app is open: iOS cancels a subscription whose pushes show nothing.
      self.registration.showNotification(notice.title, { body: notice.body, tag: notice.tag, renotify: true, icon: "/api/icon/192", data: notice.url }),
      typeof notice.unread === "number" && self.navigator.setAppBadge?.(notice.unread).catch(() => {}),
      windows().then((list) => list.forEach((w) => w.postMessage({ type: "mail" }))),
    ]),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data || "/";
  event.waitUntil(
    windows().then(async ([open]) => {
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      open.postMessage({ type: "open", url });
    }),
  );
});
