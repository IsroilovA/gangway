import { invalid, type MessageData } from "@earendil-works/pi-roam/v1";

/** An error for whoever asked. `why`: for the log and for agents. `message`: what a person reads. */
export const cannot = (why: string, message?: MessageData) =>
	invalid("args", `gangway: ${why}`, message === undefined ? undefined : { message });
