// A machine in Pi's settings: how it stands, and the way to the hub, where it is named and removed.

import { Link, Text } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import {
	ComputerIcon,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { MachineSettingsExtras } from "@earendil-works/pi-roam/v1/web/environments";
import type { GangwayConnection } from "../contract.ts";
import { messages } from "../messages.ts";
import { GangwayMachine } from "./contract.ts";

const READ = ["status"] as const;
type Props = ThingSettingsProps<typeof GangwayMachine, typeof READ>;

export function machinesPage(self: FacetSelf): void {
	thingPage(self, GangwayMachine, {
		title: messages.message("machine"),
		icon: ComputerIcon,
		views: [],
		configuration: true,
		settings: { component: MachineSettings, read: READ },
		status: { component: Status, read: READ },
	});
}

function Status({ held }: Props) {
	const { t } = useMessages(messages);
	return <Text>{t(held.data.status === "ready" ? "ready" : "notReached")}</Text>;
}

function MachineSettings({ workspace, thing, readOnly }: Props) {
	const { t } = useMessages(messages);
	return (
		<>
			<RowNote>{t("machineNote")}</RowNote>
			<MachineSettingsExtras machine={thing} readOnly={readOnly} workspace={workspace} />
		</>
	);
}

/** For Global → Gangway, a row beside the hub's: where computers are added. */
export function ComputersRow({ held }: ThingSettingsProps<typeof GangwayConnection>) {
	const { t } = useMessages(messages);
	const connection = useWatch(held.can.manage?.connection);
	if (connection?.kind !== "connected") return null;
	return (
		<ValueRow
			control={
				<Link href={new URL("/computers", connection.hub).href} rel="noopener noreferrer" target="_blank">
					{t("computersOpen")}
				</Link>
			}
			label={t("computers")}
		/>
	);
}
