// The way to your other Pis, in the title bar of every page. The page asks its own address who else there is, and the
// hub answers, for whoever visits: this Pi never hears of it. Without an answer there is no hub in between, as at this
// Pi's local address. There its owner gets a link to the hub, and everyone else nothing: they may not be known there.

import { Button, ButtonLink, IconButton } from "@earendil-works/elanor-react";
import {
	CheckIcon,
	CloudOffIcon,
	ComputerIcon,
	KeyboardArrowDownIcon,
	LanIcon,
	Menu,
	useHeld,
	useMessages,
	useNarrowViewport,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import { useEffect, useState } from "react";
import { OpenPis, PIS_PATH, parsed } from "../../protocol/index.ts";
import { messages } from "../messages.ts";
import { GangwayPeople } from "../people/contract.ts";
import { gangwayPlugin } from "../plugin.ts";

const NAME = gangwayPlugin.id("switcher");

/** A long name leaves room for the page's own. */
const SHORT = { maxInlineSize: "10rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

export function Switcher() {
	const popup = usePopup();
	const [found, setFound] = useState<OpenPis | null>();
	const { open } = popup;
	// At first, and anew whenever it is opened: what came last shows until then.
	// biome-ignore lint/correctness/useExhaustiveDependencies: `open` is when.
	useEffect(() => {
		void askHere().then((answer) => setFound((last) => answer ?? last ?? null));
	}, [open]);
	if (found === undefined) return null;
	if (found === null) return <HubLink />;
	return (
		<TitleBarItem id={NAME}>
			<PiMenu found={found} popup={popup} />
		</TitleBarItem>
	);
}

async function askHere(): Promise<OpenPis | undefined> {
	try {
		const response = await fetch(PIS_PATH);
		return response.ok ? parsed(await response.text(), OpenPis) : undefined;
	} catch {
		return undefined;
	}
}

function PiMenu({
	found: { hub, pis },
	popup,
}: {
	readonly found: OpenPis;
	readonly popup: ReturnType<typeof usePopup>;
}) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const here = pis.find(({ address }) => address === location.origin)?.name;
	const label = here === undefined ? t("switchPi") : t("switchFrom", here);
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger
				data-gangway-switcher=""
				render={
					narrow || here === undefined ? (
						<IconButton aria-label={label} density="default" hierarchy="tertiary" />
					) : (
						<Button
							aria-label={label}
							hierarchy="tertiary"
							iconEnd={<KeyboardArrowDownIcon />}
							iconStart={<ComputerIcon />}
						/>
					)
				}
			>
				{narrow || here === undefined ? <ComputerIcon /> : <span style={SHORT}>{here}</span>}
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup>
						<Menu.Group>
							{pis.map(({ id, name, address, online }) => {
								const current = address === location.origin;
								return (
									<Menu.LinkItem
										aria-current={current ? "page" : undefined}
										closeOnClick
										data-gangway-pi={name}
										endAdornment={
											current ? (
												<CheckIcon />
											) : online ? undefined : (
												<CloudOffIcon aria-label={t("offlineShort")} role="img" />
											)
										}
										href={address}
										icon={<ComputerIcon />}
										key={id}
									>
										{name}
									</Menu.LinkItem>
								);
							})}
						</Menu.Group>
						<Menu.Separator />
						{/* Out of the hub's frame, where only Pis show. */}
						<Menu.LinkItem closeOnClick data-gangway-to-hub="" href={hub} icon={<LanIcon />} target="_top">
							{t("yourPis")}
						</Menu.LinkItem>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

function HubLink() {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const people = useHeld(GangwayPeople, {}, ["hub"]);
	const hub = people.kind === "ready" ? people.held.data.hub : null;
	if (hub === null) return null;
	return (
		<TitleBarItem id={NAME}>
			<ButtonLink
				aria-label={t("yourPis")}
				data-gangway-to-hub=""
				hierarchy="tertiary"
				href={hub}
				iconStart={narrow ? undefined : <LanIcon />}
			>
				{narrow ? <LanIcon /> : t("yourPis")}
			</ButtonLink>
		</TitleBarItem>
	);
}
