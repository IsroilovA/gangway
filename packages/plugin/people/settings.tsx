// Global → Gangway → People: who came in by a link, by name and email, to be removed. Pi's own list has no emails. An
// owner's alone: nobody else gets it from the server.

import { Button, Stack } from "@earendil-works/elanor-react";
import { AllPeople, type PersonId } from "@earendil-works/pi-roam/v1";
import { ConfirmSheet, RowHeading, RowList, useHeld, useMessages, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { useAllPeople } from "@earendil-works/pi-roam/v1/web/kit";
import { useState } from "react";
import { messages } from "../messages.ts";
import { GangwayPeople } from "./contract.ts";

export function PeopleSettings() {
	const { t } = useMessages(messages);
	const ours = useHeld(GangwayPeople, {}, ["guests"]);
	const all = useAllPeople();
	const pis = useHeld(AllPeople, {}, []);
	const [removing, setRemoving] = useState<{ readonly person: PersonId; readonly name: string }>();
	if (ours.kind !== "ready" || all.kind !== "ready" || pis.kind !== "ready") return null;
	const people = pis.held.plain;
	const names = new Map(all.rows.map(({ person, name }) => [person, name]));
	const guests = ours.held.data.guests.map(({ person, who }) => {
		const known = who.by === "email" ? who.id : t("noEmail");
		return { person, known, name: names.get(person) ?? known };
	});
	if (guests.length === 0) return null;
	return (
		<Stack align="stretch" data-gangway-people="" gap="xxSmall">
			<RowHeading>{t("people")}</RowHeading>
			<RowList>
				{guests.map(({ person, name, known }) => (
					<ValueRow
						control={
							<Button
								aria-label={t("removeOf", name)}
								hierarchy="tertiary"
								onClick={() => setRemoving({ person, name })}
							>
								{t("remove")}
							</Button>
						}
						data={{ "data-gangway-guest": known }}
						description={known}
						key={person}
						label={name}
					/>
				))}
			</RowList>
			{removing === undefined ? null : (
				<ConfirmSheet
					act={t("remove")}
					data={{ "data-gangway-remove-confirm": "" }}
					onClose={() => setRemoving(undefined)}
					onConfirm={(ctx) => people.removePerson({ person: removing.person }, ctx)}
					text={t("removeText")}
					title={t("removeTitle", removing.name)}
				/>
			)}
		</Stack>
	);
}
