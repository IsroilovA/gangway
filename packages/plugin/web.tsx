// The plugin on the page: Global → Gangway, a field in Share, and the switcher in the title bar.

import { Stack } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { PublicIcon, pageHold, type ThingSettingsProps, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ShareParts } from "@earendil-works/pi-roam/v1/web/things";
import { ConnectionSettings, Disconnect } from "./connection/settings.tsx";
import { GangwayConnection } from "./contract.ts";
import { ComputersRow, machinesPage } from "./machines/settings.tsx";
import { messages } from "./messages.ts";
import { pagesPage } from "./pages/settings.ts";
import { PeopleSettings } from "./people/settings.tsx";
import { AddByEmail } from "./people/share-part.tsx";
import { gangwayPlugin } from "./plugin.ts";
import { Switcher } from "./switcher/switcher.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, GangwayConnection, {
		title: messages.message("title"),
		icon: PublicIcon,
		views: [],
		configuration: true,
		settings: { component: GangwaySettings },
	});
	self.contribute(ShareParts, [{ slot: "share", part: gangwayPlugin.id("add"), order: 0, component: AddByEmail }]);
	pagesPage(self);
	machinesPage(self);
	pageHold(self, Switcher);
	self.contribute(Translations, messages.translations);
});

function GangwaySettings(props: ThingSettingsProps<typeof GangwayConnection>) {
	return (
		<Stack align="stretch" gap="large">
			<ConnectionSettings {...props}>
				<ComputersRow {...props} />
			</ConnectionSettings>
			<PeopleSettings />
			<Disconnect {...props} />
		</Stack>
	);
}
