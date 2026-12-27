// A list of hosts, a Pi's or a computer's: open one that has an address, rename or remove one.

import { NAME_MAX } from "@gangway/protocol";
import { type ReactNode, useState } from "react";
import { ask } from "../../../core/web/ask.ts";
import { Dialog } from "../../../core/web/dialog.tsx";
import { Menu } from "../../../core/web/menu.tsx";

type Listed = {
	readonly id: string;
	readonly name: string;
	readonly online: boolean;
	/** Where it opens. A computer doesn't. */
	readonly address?: string;
};

type Props = {
	readonly hosts: readonly Listed[];
	/** The hub went silent: what it last said may be over. */
	readonly stale: boolean;
	/** What a Pi's address opens as, if not itself. */
	readonly leadsTo?: ((address: string) => string) | undefined;
	/** For the owner alone. `removing`: what is lost by it. */
	readonly changes?: { readonly removing: ReactNode; readonly onChanged: () => void } | undefined;
};

type Changing = { readonly how: "rename" | "remove"; readonly host: Listed };

export function HostList({ hosts, stale, leadsTo = (address) => address, changes }: Props) {
	const [changing, setChanging] = useState<Changing>();
	const close = () => {
		setChanging(undefined);
		changes?.onChanged();
	};
	return (
		<>
			<ul className="list">
				{hosts.map((host) => (
					<li className="row" key={host.id}>
						<Named
							href={host.address && leadsTo(host.address)}
							name={host.name}
							status={stale ? "unknown" : host.online ? "online" : "offline"}
						/>
						{changes === undefined ? null : (
							<Menu label={`More for ${host.name}`}>
								<button
									className="menu-item"
									onClick={() => setChanging({ how: "rename", host })}
									type="button"
								>
									Rename
								</button>
								<button
									className="menu-item danger"
									onClick={() => setChanging({ how: "remove", host })}
									type="button"
								>
									Remove
								</button>
							</Menu>
						)}
					</li>
				))}
			</ul>
			{changing?.how === "rename" ? <Rename host={changing.host} onClose={close} /> : null}
			{changing?.how === "remove" ? (
				<Dialog
					act="Remove"
					danger
					onAct={() => ask("DELETE", `/api/hosts/${changing.host.id}`)}
					onClose={close}
					title={`Remove ${changing.host.name}?`}
				>
					{changes?.removing}
				</Dialog>
			) : null}
		</>
	);
}

const STATUS = { online: "Online", offline: "Offline", unknown: "Unknown" } as const;

/** Online is the usual, and only a dot to those who see it. */
function Named({
	name,
	href,
	status,
}: {
	readonly name: string;
	readonly href: string | undefined;
	readonly status: keyof typeof STATUS;
}) {
	const what = (
		<>
			<span className="dot" />
			<span className="row-name cut">{name}</span>
			<span className={status === "online" ? "unseen" : "row-more"}>{STATUS[status]}</span>
		</>
	);
	return href === undefined ? (
		<div className="row-main" data-status={status}>
			{what}
		</div>
	) : (
		<a className="row-main" data-status={status} href={href}>
			{what}
		</a>
	);
}

function Rename({ host, onClose }: { readonly host: Listed; readonly onClose: () => void }) {
	const [name, setName] = useState(host.name);
	return (
		<Dialog
			act="Rename"
			disabled={name.trim() === ""}
			onAct={() => ask("PUT", `/api/hosts/${host.id}`, { name })}
			onClose={onClose}
			title={`Rename ${host.name}`}
		>
			<input
				aria-label="Name"
				autoComplete="off"
				maxLength={NAME_MAX}
				onChange={(event) => setName(event.target.value)}
				onFocus={(event) => event.target.select()}
				value={name}
			/>
			{host.address === undefined ? null : <p className="soft">Its address stays {new URL(host.address).host}.</p>}
		</Dialog>
	);
}
