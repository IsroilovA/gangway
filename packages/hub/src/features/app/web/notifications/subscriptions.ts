// This browser's push subscriptions, one for each Pi that is on. A subscription belongs to one service worker's
// registration and to one Pi's key, so each Pi has a registration of its own, by its id. They all run one script.

import type { OpenPi } from "@gangway/protocol";
import { WORKER_PATH, workerFolder } from "../../contract.ts";
import type { Over, PushAddress, Standing } from "./messages.ts";

/** Whether this browser can notify. */
export function standing(): Standing {
	const { userAgent, maxTouchPoints } = navigator;
	// An iPad says it is a Mac, one with touch.
	if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) {
		if (!matchMedia("(display-mode: standalone)").matches) return "notOnHomeScreen";
		// Since 18.4 a tap opens the page it should there, and since then a page has this too.
		if (!("pushManager" in window)) return "oldSystem";
	}
	if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return "unsupported";
	const { permission } = Notification;
	return permission === "default" ? "notAsked" : permission === "granted" ? "allowed" : "denied";
}

/** The browser's address for pushes that `pi` signs with `key`: the one it has, or a new one. */
export async function subscribe({ id, address }: OpenPi, key: string): Promise<PushAddress> {
	// The script learns from its own address whose it is.
	const script = `${WORKER_PATH}?${new URLSearchParams({ pi: address })}`;
	const registration = await navigator.serviceWorker.register(script, { scope: workerFolder(id) });
	await active(registration);
	const { pushManager } = registration;
	const options = { userVisibleOnly: true, applicationServerKey: key };
	const subscription = await pushManager.subscribe(options).catch(async (error: unknown) => {
		// It has one for a key the Pi lost, which takes no push any more.
		const before = await pushManager.getSubscription();
		if (before === null) throw error;
		await before.unsubscribe();
		return pushManager.subscribe(options);
	});
	const { endpoint = "", keys } = subscription.toJSON();
	return { endpoint, p256dh: keys?.p256dh ?? "", auth: keys?.auth ?? "" };
}

/** Takes what is over off the screen, of what `pi` had shown. */
export async function takeAway(pi: OpenPi, over: Over): Promise<void> {
	for (const shown of (await (await registrationOf(pi))?.getNotifications()) ?? []) {
		const { tag, place } = (shown.data ?? {}) as { readonly tag?: string; readonly place?: string };
		if ("tag" in over ? tag === over.tag : over.places.includes(place ?? "")) shown.close();
	}
}

export async function unsubscribe(pi: OpenPi): Promise<void> {
	await end(await registrationOf(pi));
}

/** Ends the subscriptions of all but `pis`. */
export async function keepOnly(pis: readonly OpenPi[]): Promise<void> {
	const kept = pis.map(({ id }) => location.origin + workerFolder(id));
	// The hub has no other service workers.
	const all = (await workers()?.getRegistrations()) ?? [];
	await Promise.all(all.filter(({ scope }) => !kept.includes(scope)).map(end));
}

/** The subscription goes with its registration. What it showed would stay, and a tap on it do nothing. */
async function end(registration: ServiceWorkerRegistration | undefined): Promise<void> {
	for (const shown of (await registration?.getNotifications()) ?? []) shown.close();
	await registration?.unregister();
}

const registrationOf = ({ id }: OpenPi) => workers()?.getRegistration(workerFolder(id));

/** A browser has none in a private window, for one. */
const workers = (): ServiceWorkerContainer | undefined => navigator.serviceWorker;

/** A browser subscribes only with a worker that has started. */
function active({ active, waiting, installing }: ServiceWorkerRegistration): Promise<void> {
	const worker = installing ?? waiting;
	if (active !== null || worker === null) return Promise.resolve();
	return new Promise((resolve, reject) => {
		worker.addEventListener("statechange", () => {
			if (worker.state === "activated") resolve();
			if (worker.state === "redundant") reject(new Error("The service worker didn't start"));
		});
	});
}
