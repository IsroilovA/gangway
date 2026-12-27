// Global → Gangway: connect this Pi, see how it stands, disconnect it. An owner's; others read it.

import { Button, Link, Stack } from "@earendil-works/elanor-react";
import {
	type Access,
	ActionRow,
	ConfirmSheet,
	ErrorLine,
	InputRow,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMe,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useState } from "react";
import type { ConnectionState, GangwayConnection } from "../contract.ts";
import { messages } from "../messages.ts";

type Managed = Access<typeof GangwayConnection.contract, "manage">;
type Connected = Extract<ConnectionState, { kind: "connected" }>;
type Waiting = Extract<ConnectionState, { kind: "pairing" }>;

type Props = ThingSettingsProps<typeof GangwayConnection>;

/** Whether the reader may change the connection. The server judges it again. */
function useOwner({ readOnly }: Props): boolean {
	const me = useMe();
	return !readOnly && me?.kind === "person" && me.owner;
}

/** `children`: rows of others beside those of the connected hub. */
export function ConnectionSettings({ children, ...props }: Props & { readonly children: ReactNode }) {
	const { t } = useMessages(messages);
	const { manage } = props.held.can;
	const connection = useWatch(manage?.connection);
	const device = useWatch(manage?.device);
	const owner = useOwner(props);
	if (manage === undefined || connection === undefined || device === undefined) return null;
	return (
		<Stack align="stretch" data-gangway={connection.kind} gap="xxSmall">
			{connection.kind === "connected" ? (
				<ConnectedRows connection={connection}>{children}</ConnectedRows>
			) : !owner ? (
				<RowNote>{t("ownerOnly")}</RowNote>
			) : connection.kind === "pairing" ? (
				<PairingRows manage={manage} pairing={connection} />
			) : (
				<ConnectForm device={device} failed={connection.failed} manage={manage} />
			)}
		</Stack>
	);
}

function ConnectForm({
	manage,
	device,
	failed,
}: {
	readonly manage: Managed;
	readonly device: string;
	readonly failed: Extract<ConnectionState, { kind: "none" }>["failed"];
}) {
	const { t } = useMessages(messages);
	const [hub, setHub] = useState("");
	const [name, setName] = useState(device);
	const action = useAction(manage);
	const missing = hub.trim() === "" || name.trim() === "";
	const connect = () => {
		if (!missing && !action.pending) void action.run((ctx) => manage.connect({ hub, name }, ctx));
	};
	return (
		<>
			<RowNote>{t("intro")}</RowNote>
			<RowList>
				<InputRow
					data={{ "data-gangway-hub": "" }}
					label={t("hub")}
					onChange={setHub}
					onSubmit={connect}
					placeholder="https://hub.example.com"
					value={hub}
				/>
				<InputRow
					data={{ "data-gangway-name": "" }}
					label={t("name")}
					onChange={setName}
					onSubmit={connect}
					value={name}
				/>
			</RowList>
			<RowNote>{t("nameHint")}</RowNote>
			<ErrorLine
				text={action.error ?? (failed === "no" ? undefined : t(failed === "expired" ? "notApproved" : "notKept"))}
			/>
			<Stack align="end">
				<Button data-gangway-connect="" disabled={missing} onClick={connect} pending={action.pending}>
					{t("connect")}
				</Button>
			</Stack>
		</>
	);
}

function PairingRows({ manage, pairing }: { readonly manage: Managed; readonly pairing: Waiting }) {
	const { t } = useMessages(messages);
	const action = useAction(manage);
	return (
		<>
			<RowNote>{t("pairingHint", new URL(pairing.hub).host)}</RowNote>
			<RowList>
				<ValueRow
					data={{ "data-gangway-code": pairing.code }}
					label={t("code")}
					value={<strong>{pairing.code}</strong>}
				/>
			</RowList>
			<ErrorLine text={action.error} />
			<Stack align="end">
				<Stack direction="row" gap="small">
					<Button
						hierarchy="secondary"
						onClick={() => void action.run((ctx) => manage.cancel({}, ctx))}
						pending={action.pending}
					>
						{t("cancel")}
					</Button>
					<Button
						data-gangway-approve={pairing.approveAt}
						onClick={() => window.open(pairing.approveAt, "_blank", "noopener")}
					>
						{t("approve")}
					</Button>
				</Stack>
			</Stack>
		</>
	);
}

function ConnectedRows({
	connection: { hub, address, link },
	children,
}: {
	readonly connection: Connected;
	readonly children: ReactNode;
}) {
	const { t } = useMessages(messages);
	const problem = link === "unknown" || link === "mismatched" || link === "replaced";
	return (
		<RowList>
			<ValueRow
				data={{ "data-gangway-link": link }}
				description={problem ? t(link) : undefined}
				label={t("status")}
				value={problem ? undefined : t(link)}
			/>
			<ValueRow control={<OutLink href={hub} />} label={t("connectedTo")} />
			<ValueRow control={<OutLink href={address} />} label={t("address")} />
			{children}
		</RowList>
	);
}

/** Below all else of Gangway's. */
export function Disconnect(props: Props) {
	const { t } = useMessages(messages);
	const { manage } = props.held.can;
	const connection = useWatch(manage?.connection);
	const owner = useOwner(props);
	const [asking, setAsking] = useState(false);
	if (manage === undefined || connection?.kind !== "connected" || !owner) return null;
	return (
		<>
			<RowList>
				<ActionRow
					danger
					data={{ "data-gangway-disconnect": "" }}
					label={t("disconnect")}
					onChoose={() => setAsking(true)}
				/>
			</RowList>
			{asking ? (
				<ConfirmSheet
					act={t("disconnect")}
					data={{ "data-gangway-disconnect-confirm": "" }}
					onClose={() => setAsking(false)}
					onConfirm={(ctx) => manage.disconnect({}, ctx)}
					text={t("disconnectText")}
					title={t("disconnectTitle")}
				/>
			) : null}
		</>
	);
}

function OutLink({ href }: { readonly href: string }) {
	return (
		<Link href={href} rel="noopener noreferrer" target="_blank">
			{new URL(href).host}
		</Link>
	);
}
