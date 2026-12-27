// What the scripted model does when it is asked to do something on a computer: the scripts a real one might write for
// Pi's code mode.

/** The script for what a person said, if it is about a computer. Pi writes who said it before their words. */
export function commandScript(said: string): string | undefined {
	const command = /\brun: (.+)$/.exec(said)?.[1];
	if (command !== undefined) return `return (await tools.bash({ command: ${JSON.stringify(command)} })).output;`;
	const over = /\bclose port (\d+)$/.exec(said)?.[1];
	if (over !== undefined) return `return await tools.pi__ports__forwards__close({ port: ${over} });`;
	const port = /\bopen port (\d+)$/.exec(said)?.[1];
	if (port !== undefined) return `return (await tools.pi__ports__forwards__open({ port: ${port} })).url;`;
	// Of the computer use plugin, if it is there.
	if (said.endsWith("computer use status")) return "return await tools.badlogic__mac_cu__tools__status({});";
	return undefined;
}
