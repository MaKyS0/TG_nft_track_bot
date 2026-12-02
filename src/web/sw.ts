/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';

declare let self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Both apps open offline: the cabinet under /admin/, the customer app everywhere else.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/admin/index.html'), { allowlist: [/^\/admin(\/|$)/] }));
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/admin(\/|$)/, /^\/api\//, /^\/demo\//] }));

// The menu: fresh when online, the last copy when not.
registerRoute(({ url }) => url.pathname === '/api/catalog', new NetworkFirst({ cacheName: 'catalog', networkTimeoutSeconds: 5 }));
registerRoute(({ url }) => url.pathname.startsWith('/api/asset/'), new CacheFirst({ cacheName: 'assets', plugins: [new ExpirationPlugin({ maxEntries: 20 })] }));
// Dish photos never change under the same address: keep the last few hundred for a quick menu.
registerRoute(
  ({ url }) => url.origin === self.location.origin && (url.pathname.startsWith('/api/img/') || url.pathname.startsWith('/demo/')),
  new CacheFirst({ cacheName: 'photos', plugins: [new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 30 * 24 * 3600 })] }),
);

self.addEventListener('push', (event) => {
  let data = { title: 'Новый заказ', body: '', url: '/admin/', tag: 'order' };
  try {
    data = { ...data, ...(event.data?.json() ?? {}) };
  } catch {
    /* a push without a JSON body still shows the default text */
  }
  const options = {
    body: data.body,
    tag: data.tag,
    renotify: true,
    icon: '/icons/admin-192.png',
    badge: '/icons/badge-96.png',
    data: { url: data.url },
  } as NotificationOptions;
  event.waitUntil(self.registration.showNotification(data.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data?.url as string | undefined) ?? '/admin/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const cabinet = windows.find((w) => new URL(w.url).pathname.startsWith('/admin'));
      if (cabinet) {
        await cabinet.focus();
        await cabinet.navigate(url).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
