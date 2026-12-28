// A Pi's page as far as the app can tell: Pi's bridge, and the notifications contract. It has a button for each thing to
// ask, and keeps what it hears.

/** Its query says `asks`: it turns them on at its start, without a press. `key`: whose pushes it asks for. */
export const askingPage = (hub: string, key: string): string => `<!doctype html>
<meta name="viewport" content="width=device-width"><title>Pi</title>
<button id="on">On</button> <button id="off">Off</button>
<script>
window.heard = [];
let asks = 0;
const say = (channel, message) => parent.postMessage({ channel, message: { version: 1, ...message } }, ${JSON.stringify(hub)});
window.ask = (message) => say("pi-notifications", message);
window.where = () => say("pi-host", { kind: "route", key: location.pathname + location.search });
let port;
addEventListener("message", ({ data: { channel, message }, ports }) => {
	if (channel === "pi-notifications") return void heard.push(message);
	if (message.kind === "hello") { port = ports[0]; where(); }
	if (message.kind === "navigate") { history.pushState(null, "", message.key); where(); }
});
addEventListener("pagehide", () => port?.postMessage({ channel: "pi-host", message: { version: 1, kind: "bye" } }));
document.getElementById("on").onclick = () => ask({ kind: "turnOn", ask: ++asks, key: ${JSON.stringify(key)} });
document.getElementById("off").onclick = () => ask({ kind: "turnOff", ask: ++asks });
say("pi-host", { kind: "hello", appearance: "system" });
if (location.search === "?asks") ask({ kind: "turnOn", ask: 100, key: ${JSON.stringify(key)} });
</script>`;
