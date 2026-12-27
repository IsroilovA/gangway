import { type Browser, chromium, type Page } from "playwright-core";

const executablePath = process.env.CHROMIUM_BIN;
/** The browser on this computer: `CHROMIUM_BIN` names one, else Chrome. */
const HERE = executablePath === undefined ? { channel: "chrome" } : { executablePath };

export const startBrowser = (args: string[] = []): Promise<Browser> => chromium.launch({ ...HERE, args });

/** `url` as an app opened from a phone's home screen: a window of its own, and nothing known from before. */
export async function startApp(url: string, colorScheme: "light" | "dark" = "light"): Promise<Page> {
	const context = await chromium.launchPersistentContext("", {
		...HERE,
		args: [`--app=${url}`],
		hasTouch: true,
		colorScheme,
		// With one of Playwright's own, Chrome shows no app.
		viewport: null,
	});
	const page = context.pages()[0] ?? (await context.waitForEvent("page"));
	await page.setViewportSize({ width: 390, height: 844 });
	return page;
}
