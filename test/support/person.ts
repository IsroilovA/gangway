// What people do in a browser at the hub.

import type { Page } from "playwright-core";

const isBack = (url: URL) =>
	url.hostname.endsWith(".gangway.localhost") && !["/sign-in", "/join"].includes(url.pathname);

/** Proves at the sign-in service to be `who`. */
async function prove(page: Page, who: string): Promise<void> {
	const name = page.locator("input[name=login]");
	// The hub asks first only where someone was signed in before, or was refused.
	const first = page
		.getByRole("button", { name: "Continue with email" })
		.or(page.getByRole("link", { name: "Continue with email" }));
	// Within a second of the last time, the sign-in service still knows this browser and asks nothing.
	await Promise.race([first.or(name).waitFor(), page.waitForURL(isBack)]);
	if (await first.isVisible()) await first.click();
	await Promise.race([name.waitFor(), page.waitForURL(isBack)]);
	if (isBack(new URL(page.url()))) return;
	await name.fill(who);
	await page.locator("input[name=password]").fill("anything");
	await page.locator("button[type=submit]").click();
}

export async function signIn(page: Page, who = "owner"): Promise<void> {
	await prove(page, who);
	await page.waitForURL(isBack);
}

/** Has the owner connect the Pi that `link` opens, at its local address in `page`, and goes on to approve it in `hub`. */
export async function connectPi(
	page: Page,
	hub: Page,
	link: string,
	{ hub: address, name }: { readonly hub: string; readonly name: string },
): Promise<void> {
	await page.goto(link);
	await page.getByRole("button", { name: "Coding" }).click();
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page.getByRole("button", { name: "Gangway", exact: true }).click();
	await page.getByRole("textbox", { name: "Hub address" }).fill(address);
	await page.getByRole("textbox", { name: "This Pi's name" }).fill(name);
	await page.locator("[data-gangway-connect]").click();
	const approve = page.locator("[data-gangway-approve]");
	await approve.waitFor();
	await hub.goto((await approve.getAttribute("data-gangway-approve")) ?? "");
}

/** Waits until `page` is in the Pi at `address`: the sign-in on the way there leads on by itself. */
export async function arrived(page: Page, address: string): Promise<void> {
	await page.waitForURL(`${address}/**`);
	await page.locator("[data-gangway-switcher]").waitFor();
}
