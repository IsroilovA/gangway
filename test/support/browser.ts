import { type Browser, chromium } from "playwright-core";

/** The browser on this computer: `CHROMIUM_BIN` names one, else Chrome. */
export function startBrowser(args: string[] = []): Promise<Browser> {
	const executablePath = process.env.CHROMIUM_BIN;
	return chromium.launch(executablePath === undefined ? { channel: "chrome", args } : { executablePath, args });
}
