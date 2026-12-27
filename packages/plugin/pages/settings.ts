// Which tools for published pages agents have, among the other agent tools in Settings.

import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { CheckRow, PublicIcon } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { messages } from "../messages.ts";
import { PAGE_SWITCHES, PagesKind } from "./contract.ts";

export function pagesPage(self: FacetSelf): void {
	switchesPage(self, PagesKind, {
		title: messages.message("pages"),
		icon: PublicIcon,
		makeRow: CheckRow,
		note: messages.message("pagesNote"),
		hiddenLine: messages.message("pagesHidden"),
		switches: PAGE_SWITCHES,
		labels: {
			publish: { label: messages.message("pagesPublish"), line: messages.message("pagesPublishLine") },
			list: { label: messages.message("pagesList") },
			delete: { label: messages.message("pagesDelete") },
		},
	});
}
