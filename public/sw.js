// Self-destructing Service Worker to cleanly retire the legacy Jekyll/Hux PWA cache.
const scopePath = new URL(self.registration.scope).pathname;
const cacheNamespace = `main-${encodeURIComponent(scopePath)}-`;
const legacyRootCaches = ["main-precache-then-runtime", "main-precache-v1", "main-runtime"];

self.addEventListener("install", () => {
	self.skipWaiting();
});

	self.addEventListener("activate", (event) => {
		event.waitUntil(
			(async () => {
				let blogCaches = [];
				try {
					const cacheNames = await caches.keys();
					blogCaches = cacheNames.filter((name) =>
						name.startsWith(cacheNamespace) ||
						(scopePath === "/" && legacyRootCaches.includes(name)),
					);
				} catch {
					// Ignore storage errors during cleanup
				}
				await Promise.all(blogCaches.map(async (name) => {
					try {
						await caches.delete(name);
					} catch {
						// Continue cleanup even when one cache cannot be deleted
					}
				}));
				try {
					await self.registration.unregister();
				} catch {
					// Continue notifying existing clients even if unregistering fails
				}
				let clients = [];
				try {
					clients = await self.clients.matchAll({ type: "window" });
				} catch {
					// No clients can be refreshed when client lookup fails
				}
				await Promise.all(clients.map(async (client) => {
					try {
						await client.navigate(client.url);
					} catch {
						// Ignore non-navigable clients
					}
				}));
			})(),
		);
});
