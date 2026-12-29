// Notifications only: this worker caches nothing.

// Every push must show something, or iOS takes the permission away.
self.addEventListener('push', (event) => {
  let n = {};
  try {
    n = event.data.json() || {};
  } catch {
    /* the general text below */
  }
  event.waitUntil(
    self.registration.showNotification(n.title || 'Package update', {
      body: n.body || '',
      tag: n.tag || 'update',
      renotify: true,
      icon: '/icons/icon-192.png',
      data: { url: typeof n.url === 'string' && /^\/(?!\/)/.test(n.url) ? n.url : '/' },
    })
  );
});

// A tap opens that package, in the app that is already open if there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async ([open]) => {
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      open.postMessage({ open: url });
    })
  );
});
