self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath = event.notification.data?.path || "/superadmin";
  const targetUrl = new URL("/", self.location.origin);
  targetUrl.hash = targetPath;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
      const client = clients.find((candidate) => new URL(candidate.url).origin === self.location.origin);
      if (client) {
        const navigatedClient = await client.navigate(targetUrl.href);
        return navigatedClient?.focus();
      }
      return self.clients.openWindow(targetUrl.href);
    })
  );
});
