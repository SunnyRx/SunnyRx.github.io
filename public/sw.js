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
			try {
				const cacheNames = await caches.keys();
				const blogCaches = cacheNames.filter((name) =>
					name.startsWith(cacheNamespace) ||
					(scopePath === "/" && legacyRootCaches.includes(name)),
				);
				await Promise.all(blogCaches.map((name) => caches.delete(name)));
			} catch {
				// Ignore storage errors during cleanup
			}
			await self.registration.unregister();
			const clients = await self.clients.matchAll({ type: "window" });
			for (const client of clients) {
				try {
					client.navigate(client.url);
				} catch {
					// Ignore non-navigable clients
				}
			}
		})(),
	);
});
