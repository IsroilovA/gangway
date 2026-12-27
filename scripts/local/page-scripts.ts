// What the scripted model does when it is asked about pages: the scripts a real one might write for Pi's code mode.

/** `edition`: something to tell one from the next by. */
const files = (edition: string) => ({
	"index.html": `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>A trip to the sea</title>
<link rel="stylesheet" href="style.css">
<main><h1>A trip to the sea</h1><p id="edition">${edition}</p>
<img src="images/sea.svg" alt="The sea" width="640" height="320">
<p>What to bring is <a href="more/packing.html">on its own page</a>. <a href="plan.csv" download>The plan</a> is a file.</p></main>
<script>document.body.dataset.ran = "yes"</script></html>`,
	"style.css":
		"body{margin:0;font:18px/1.6 system-ui;color:#12333b;background:#f4faf9}main{max-width:40rem;margin:auto;padding:2rem 1rem}img{width:100%;height:auto;border-radius:12px}",
	"images/sea.svg":
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320"><rect width="640" height="320" fill="#bfe3ee"/><circle cx="500" cy="80" r="36" fill="#ffd166"/><path d="M0 200q80-40 160 0t160 0 160 0 160 0v120H0z" fill="#2a7f9e"/></svg>',
	"more/packing.html":
		'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Packing</title><link rel="stylesheet" href="../style.css"><main><h1>Packing</h1><ul><li>Towel</li><li>Hat</li></ul><a href="../">Back</a></main></html>',
	"plan.csv": "day,what\nSaturday,Drive\nSunday,Swim\n",
});

const FOLDER = "a-trip-to-the-sea";

/** The script for what a person said, if it is about pages. */
export function pageScript(said: string): string | undefined {
	const text = said.toLowerCase();
	const pages = "tools.gangway__pi__pages__";
	if (/\bdelete\b.*\bpage/.test(text))
		return `const { pages: [last] } = await ${pages}list({});
await ${pages}delete({ page: last.page });
return "Deleted " + last.address;`;
	if (!/\bpublish\b/.test(text)) return undefined;
	const again = /\bagain\b/.test(text);
	const write = `for (const [path, content] of Object.entries(${JSON.stringify(files(again ? "Second edition" : "First edition"))}))
	await tools.write({ path: "${FOLDER}/" + path, content });`;
	const name = /\bas ([\w-]+)/.exec(text)?.[1];
	const args = [
		`path: "${FOLDER}", title: "A trip to the sea"`,
		...(/\bpublic\b/.test(text) ? ["public: true"] : []),
		...(name === undefined ? [] : [`name: "${name}"`]),
	].join(", ");
	return again
		? `${write}
const { pages: [last] } = await ${pages}list({});
return (await ${pages}publish({ ${args}, page: last.page })).published.address;`
		: `${write}
return (await ${pages}publish({ ${args} })).published.address;`;
}
