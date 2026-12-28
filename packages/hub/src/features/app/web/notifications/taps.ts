// A tap on a notification while the app is open: the service worker asks its pages, and the first that takes it goes
// there. Without one it opens the app anew.

import { TAP } from "../../contract.ts";

/** Calls `go` with the address of each tap, until the function it answers is called. `go` says whether it goes there. */
export function onTap(go: (url: string) => boolean | Promise<boolean>): () => void {
	const tapped = async ({ data, ports: [port] }: MessageEvent) => {
		if (data?.type === TAP && (await go(data.url))) port?.postMessage(true);
	};
	const workers: ServiceWorkerContainer | undefined = navigator.serviceWorker;
	workers?.addEventListener("message", tapped);
	workers?.startMessages();
	return () => workers?.removeEventListener("message", tapped);
}
