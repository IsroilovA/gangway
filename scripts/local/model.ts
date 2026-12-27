// A model that says a few words back, slowly enough to see them arrive. Asked to publish or delete a page, or
// to run a command, it uses Pi's tools for that, as a real one would (`page-scripts.ts`, `command-scripts.ts`). It speaks OpenAI's chat completions, as many local models do,
// so Pi talks to it as to any other.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { commandScript } from "./command-scripts.ts";
import { pageScript } from "./page-scripts.ts";

const WORD_MS = 40;

export type LocalModel = { readonly url: string; readonly stop: () => void };

export async function startModel(): Promise<LocalModel> {
	const server = createServer((request, response) => {
		answer(request, response).catch(() => response.destroy());
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
		stop: () => {
			server.close();
			server.closeAllConnections();
		},
	};
}

async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
	let source = "";
	for await (const chunk of request) source += chunk;
	const { messages = [] }: Body = JSON.parse(source || "{}");
	const last = messages.at(-1);
	const said = textOf(messages.findLast(({ role }) => role === "user")).trim() || "nothing";
	const script = last?.role === "tool" ? undefined : (commandScript(said) ?? pageScript(said));
	const words = last?.role === "tool" ? `Done: ${outcome(textOf(last))}` : `I am a scripted model. You said: ${said}`;
	response.writeHead(200, { "content-type": "text/event-stream" });
	const send = (delta: object, finish: string | null = null) =>
		response.write(
			`data: ${JSON.stringify({
				id: "scripted",
				object: "chat.completion.chunk",
				created: 0,
				model: "scripted",
				choices: [{ index: 0, delta, finish_reason: finish }],
			})}\n\n`,
		);
	send({ role: "assistant", content: "" });
	if (script !== undefined) {
		const call = { name: "codemode", arguments: JSON.stringify({ code: script }) };
		send({ tool_calls: [{ index: 0, id: `call-${messages.length}`, type: "function", function: call }] });
		send({}, "tool_calls");
		response.end("data: [DONE]\n\n");
		return;
	}
	for (const word of words.split(/(?<= )/)) {
		send({ content: word });
		await sleep(WORD_MS);
	}
	send({}, "stop");
	response.end("data: [DONE]\n\n");
}

type Message = { readonly role: string; readonly content: unknown };
type Body = { readonly messages?: readonly Message[] };

function textOf(message: Message | undefined): string {
	const content = message?.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((part: { text?: string }) => part.text ?? "").join(" ");
}

/** What a script answered, without what Pi says of it before. */
const outcome = (result: string): string => (result.split("Output:")[1] ?? result).replace(/\s+/g, " ").trim();
