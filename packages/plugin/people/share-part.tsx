// At the top of Pi's Share: add someone by email and give them a role right here, in one go. An owner's alone. Pi's own
// ways to share stay as they are.

import { Button, Stack } from "@earendil-works/elanor-react";
import { RUNGS, type Rung } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	PickRow,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { useState } from "react";
import { messages } from "../messages.ts";
import { GangwayPeople } from "./contract.ts";

export function AddByEmail({ workspace, thing }: SharePartProps) {
	const { t } = useMessages(messages);
	const people = useHeld(GangwayPeople, {}, ["hub"]);
	const place = useWorkspace(workspace, []);
	const share = place.kind === "ready" ? place.held.can.share : undefined;
	const action = useAction(share);
	const [email, setEmail] = useState("");
	const [role, setRole] = useState<Rung>("participant");
	if (people.kind !== "ready" || share === undefined) return null;
	const { hub } = people.held.data;
	if (hub === null) return null;
	const list = people.held.plain;
	const typed = email.trim() !== "";
	const add = () => {
		if (!typed || action.pending) return;
		void action.run(async (ctx) => {
			const { person } = await list.add({ email }, ctx);
			const party = { kind: "person", person } as const;
			await share.setRole({ party, role, ...(thing === undefined ? {} : { thing }) }, ctx);
			setEmail("");
		});
	};
	return (
		<Stack align="stretch" gap="xSmall">
			<RowList>
				<InputRow
					data={{ "data-gangway-share-email": "" }}
					label={t("addByEmail")}
					onChange={setEmail}
					onSubmit={add}
					placeholder="name@example.com"
					value={email}
				/>
				{typed ? (
					<PickRow
						data={{ "data-gangway-share-role": role }}
						label={t("role")}
						onPick={setRole}
						options={RUNGS.map((value) => ({ value, label: t(value) }))}
						pending={action.pending}
						presentation="dropdown"
						value={role}
					/>
				) : null}
			</RowList>
			{typed ? (
				<>
					<RowNote>{t("addHint", new URL(hub).host)}</RowNote>
					<ErrorLine text={action.error} />
					<Stack align="end">
						<Button data-gangway-share-add="" onClick={add} pending={action.pending}>
							{t("add")}
						</Button>
					</Stack>
				</>
			) : null}
		</Stack>
	);
}
