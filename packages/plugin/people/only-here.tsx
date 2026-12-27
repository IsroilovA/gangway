// In "Your settings", beside Pi's Sign out: that it is final for someone who joined without an email. Pi asks nothing there.

import { useMessages, ValueRow } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { messages } from "../messages.ts";
import { askHere } from "../switcher/here.ts";

export function OnlyHere() {
	const { t } = useMessages(messages);
	const [is, setIs] = useState(false);
	useEffect(() => {
		void askHere().then((found) => setIs(found !== undefined && found.hub === undefined));
	}, []);
	return is ? (
		<ValueRow data={{ "data-gangway-only-here": "" }} description={t("onlyHereNote")} label={t("onlyHere")} />
	) : null;
}
