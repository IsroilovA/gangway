# Proof: where people wait

**Answer: what is left of opening a Pi is round trips of Pi's own page.** Measured with Pi Roam 1.12.0, Node 26.15.1 and Chrome, on one Mac that did other work too.

**How:** two temporary Pis, a hub, and https with HTTP/2 before it. A small proxy delayed what went between browser and hub, and between hub and Pi, each way: 40 and 40 ms,
then 100 and 100. A new connection paid its round trips. Mostly two or three tries each.

| A person waits for | 40 + 40 ms | 100 + 100 ms |
|---|---|---|
| A large file, down or up (a plain server in Pi's place) | 10.5 MB/s | 4.3 MB/s |
| The open page of a Pi, after the hub was away for 1 to 20 s | 1.6 to 4.9 s | 1.3 to 5.5 s |
| The same, after the network of the Pi's computer changed | 31 to 32 s | 31 s |
| A Pi's page, opened while the Pi restarts | 2.2 s | 4.6 s |
| A new Pi in the list, from "Connect" (since then: up to 5 s) | 1.3 s | 1.7 to 2.7 s |
| Opening a Pi, the first time | 2.4 to 2.6 s | 6.0 s |
| Opening a Pi again, or going to another (since then: 0.3 s more, below) | 1.1 to 1.3 s | 2.5 to 2.9 s |
| A new terminal | 1.05 s | 2.7 s |
| The hub's list, again | 0.3 s | 0.7 s |
| A key in a terminal | 0.2 s | 0.43 s |
| The first word of an answer | 0.38 s | 0.86 s |

At the Pi's local address: 0.1 to 0.15 s to open it, 0.12 s for a terminal, 0.05 s for a key, 0.16 s for the first word.

## What isn't ours

- **A key costs one round trip** and nothing else: an echo through hub and plugin takes 164 ms where the way there and back is 160. The rest is Pi's drawing.
- **Opening a Pi again** is one request, a WebSocket, and then several round trips in Pi's own protocol. The first time is 48 requests and 2.1 MB.
- **An open page of Pi's asks again** after 0.25 s, then twice as long each time, up to 5 s. So after a longer absence of the hub it may still wait that long.
- Pi's service worker shows an empty page once a page load takes three seconds. So the hub holds one for two at most.

## What being told instead of asking costs

Until then a Pi asked the hub for its computers every five seconds, and an open page of the hub for its list every one to four. Measured once before and once after, with 40 ms each
way between hub and Pi and none before the browser, over https, nine tries each:

| | Asking | Told |
|---|---|---|
| Requests a minute of a connected Pi nobody uses | 12 | 0 |
| Requests a minute of an open page: Pis, Computers, Pages | 60, 60, 15 | 0, over one stream |
| A new computer in the open page | up to 1 s | 0.3 s |
| Opening a Pi again (the middle one) | 0.70 s | 1.00 s |

The last is the price: the questions always left a connection to the hub, which the WebSocket of the opened page took over. Now it makes its own. Keeping one ready is left out: it
would have to be kept warm by asking, or be made on a guess.

## What a flood of strangers costs the owner

A click at a Pi whose line takes 10 Mbit/s, while one address sends as much as the hub lets it, 1 MB each time. The middle one, measured once before and once after strangers got windows of 16 KB:

| | Before | After |
|---|---|---|
| 300 calls of a webhook (64 KB each) | 1.7 s | 0.43 s |
| 58 requests of the invite page (256 KB to 1 MB each) | 16.9 s | 0.46 s |

## The hub itself

0.11 ms for a request it carries, 0.14 ms for its list. 50 open pages cost it about 1 MB. Nothing is compressed twice.

## Considered, and left

- **The hub's list with its answers inside the page:** 0.17 s less at 40 + 40, for a second way to a route's answers, beside the front door.
- **Compressing the hub's own files:** Cloudflare in front does it.
- **A larger window, or a sender that finds its own speed.** On a line of 20 Mbit/s a click behind a large file takes 0.57 s with a window of 1 MB, 0.27 s with 256 KB, and one
  second with 2 MB. A sender that adapts got 17 MB/s and 0.4 s, for 50 more lines.
- **Compressed WebSockets:** Pi sends 20 to 130 KB when a page opens. The price is memory in the hub for each.
- A network that changes without sleep is noticed after 30 seconds. A sleep longer than that is noticed within five.
