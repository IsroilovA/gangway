// Shows a Pi's pushes, also while the app is closed, and leads a tap to its page in the app. Apple's newer browsers do
// both without it. It is one Pi's alone: whoever has its push address could send anything.

/** Its Pi's address. */
const pi = new URL(self.location.href).searchParams.get("pi");

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", (event) => {
	const { title, body, navigate, data } = event.data.json().notification;
	event.waitUntil(show(title, { body, data: { ...data, url: navigate }, icon: "/icons/icon-192.png" }));
});

/** Takes the earlier one of its tag away by hand: by its tag, Chrome on a Mac would replace it without alerting. */
async function show(title, options) {
	const earlier = await self.registration.getNotifications();
	await self.registration.showNotification(title, options);
	for (const one of earlier) if (one.data?.tag === options.data.tag) one.close();
}

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const { url } = event.notification.data;
	if (isOwn(url)) event.waitUntil(open(url));
});

/** Whether `url` is the app with a page of this Pi. */
function isOwn(url) {
	const { origin, pathname, searchParams } = new URL(url);
	return origin === self.location.origin && pathname === "/app" && new URL(searchParams.get("show")).origin === pi;
}

/** In the page that was looked at last, of those that take it. A tap allows one focus or one new window. */
async function open(url) {
	for (const page of await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
		if (await takes(page, url)) return page.focus();
	return self.clients.openWindow(url);
}

const takes = (page, url) =>
	new Promise((resolve) => {
		const { port1, port2 } = new MessageChannel();
		port1.onmessage = () => resolve(true);
		setTimeout(() => resolve(false), 1000);
		page.postMessage({ type: "tap", url }, [port2]);
	});
