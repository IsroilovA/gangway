// Global → Gangway → People: who is let in by email, to be removed. They are added in Share (`share-part.tsx`). An
// owner's alone: nobody else gets it from the server.

import { Button, Stack } from "@earendil-works/elanor-react";
import {
	ConfirmSheet,
	RowHeading,
	RowList,
	RowNote,
	useHeld,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages } from "../messages.ts";
import { GangwayPeople, type Guest } from "./contract.ts";

export function PeopleSettings() {
	const { t } = useMessages(messages);
	const people = useHeld(GangwayPeople, {}, ["guests", "hub"]);
	const list = people.kind === "ready" ? people.held.plain : undefined;
	const [removing, setRemoving] = useState<Guest>();
	if (people.kind !== "ready" || list === undefined) return null;
	const { guests, hub } = people.held.data;
	// Without a hub nobody comes in by email. Those who once did can still be removed.
	if (hub === null && guests.length === 0) return null;
	return (
		<Stack align="stretch" data-gangway-people="" gap="xxSmall">
			<RowHeading>{t("people")}</RowHeading>
			{guests.length === 0 ? (
				<RowNote>{t("noPeople")}</RowNote>
			) : (
				<RowList>
					{guests.map((guest) => (
						<ValueRow
							control={
								<Button
									aria-label={t("removeOf", guest.email)}
									hierarchy="tertiary"
									onClick={() => setRemoving(guest)}
								>
									{t("remove")}
								</Button>
							}
							data={{ "data-gangway-guest": guest.email }}
							description={guest.enters ? undefined : t("noRole")}
							key={guest.id}
							label={guest.email}
						/>
					))}
				</RowList>
			)}
			{removing === undefined ? null : (
				<ConfirmSheet
					act={t("remove")}
					data={{ "data-gangway-remove-confirm": "" }}
					onClose={() => setRemoving(undefined)}
					onConfirm={(ctx) => list.remove({ id: removing.id }, ctx)}
					text={t("removeText")}
					title={t("removeTitle", removing.email)}
				/>
			)}
		</Stack>
	);
}
