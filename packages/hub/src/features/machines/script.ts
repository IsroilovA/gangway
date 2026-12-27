// The command that adds a computer, and the script it runs. The script takes pi-env from this hub, the version we
// tested, and lets pi-env do the rest: ask for its credential with the code, and start with the computer.
//
// It has a folder and a service of its own. A computer may have a pi-env already, of Pi's own and enrolled at Radius:
// given a code, that one would leave Radius for us without a word. So it is never touched, and both run side by side.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CODE_MS } from "./codes.ts";

export const SCRIPT_PATH = "/add-computer.sh";
export const PI_ENV_PATH = "/pi-env/:system";

/** The systems the script knows. pi-env has Windows and Android too, untested by its makers (`agent.md`, "Services"). */
export const SYSTEMS = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"] as const;

/** `gateway`: this hub's address as pi-env takes it. */
export const commandFor = (gateway: string, code: string): string =>
	`curl -fsSL ${gateway}${SCRIPT_PATH} | GANGWAY_CODE=${code} sh`;

/** Beside the hub's pages, once they are built: a file for each system. */
export const PI_ENV_FOLDER = "pi-env";

/** pi-env for each system, from `folder`. Read once: all who download it share it. */
export const programsIn = (folder: string): ReadonlyMap<string, Uint8Array> =>
	new Map(SYSTEMS.map((system) => [system, readFileSync(join(folder, system))]));

/** Whether a hub at `gateway` is for this computer alone: then it is there to be tried, and gone in a while. */
export const isForTrying = (gateway: string): boolean => gateway.startsWith("http:");

/** Puts pi-env in the background, so that Ctrl-C ends this script, which then ends all it started and removes it. */
const TRY = `	state="$work/state"
	agent=''
	forget() {
		trap - EXIT INT TERM HUP
		if [ -n "$agent" ]; then
			kill "$agent" 2>/dev/null || true
			wait "$agent" 2>/dev/null || true
		fi
		# Terminals outlive it otherwise.
		pkill -f "^$work/pi-env hold " 2>/dev/null || true
		rm -rf "$work"
	}
	trap forget EXIT
	trap 'exit 0' INT TERM HUP
	enroll enroll --state "$state"
	echo "Added to the hub, until you press Ctrl-C here. Nothing is installed."
	"$work/pi-env" agent --state "$state" </dev/null >/dev/null 2>&1 &
	agent=$!
	wait "$agent" || true
	echo "pi-env ended."`;

const INSTALL = `	home="$HOME/.gangway/pi-env"
	if [ -f "$home/agent.json" ] && ! grep -qF "\\"$gateway\\"" "$home/agent.json"; then
		fail "this computer belongs to another hub. Take it from there first:
  $home/bin/pi-env uninstall --state $home"
	fi
	enroll install --state "$home" --service-name gangway-pi-env "$@"
	echo "Added to the hub. Your Pis can work on this computer while pi-env runs."
	echo "To take it off again: $home/bin/pi-env uninstall --state $home"`;

/**
 * All in a function: one that arrives in part does nothing. For a hub that is only tried, it installs nothing, so its
 * command is safe in any terminal.
 */
export const scriptFor = (gateway: string, trying = isForTrying(gateway)): string => `#!/bin/sh
# Adds this computer to the Gangway hub at ${gateway}
set -eu

fail() {
	echo "Gangway: $*" >&2
	exit 1
}

enroll() {
	# What its owner calls a Mac. Elsewhere, and where that fails, its host name.
	name=$(scutil --get ComputerName 2>/dev/null || uname -n | sed 's/\\..*//')
	printf '%s\\n' "$GANGWAY_CODE" | "$work/pi-env" "$@" --gateway "$gateway" --code-stdin --name "$name" >/dev/null ||
		fail "it was not added. Codes work once and for ${CODE_MS / 60_000} minutes: get a new command at the hub."
}

main() {
	gateway='${gateway}'
	[ -n "\${GANGWAY_CODE:-}" ] || fail "the code is missing. Copy the whole command from the hub."

	case "$(uname -s)" in
		Darwin) system=darwin ;;
		Linux) system=linux ;;
		*) fail "this works on macOS and Linux only." ;;
	esac
	case "$(uname -m)" in
		arm64 | aarch64) system="$system-arm64" ;;
		x86_64 | amd64) system="$system-x64" ;;
		*) fail "there is no pi-env for this processor, $(uname -m)." ;;
	esac
	if [ "$system" = darwin-x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
		system=darwin-arm64
	fi

	work=$(mktemp -d)
	trap 'rm -rf "$work"' EXIT
	echo "Getting pi-env from $gateway"
	curl -fsSL "$gateway/pi-env/$system" -o "$work/pi-env" || fail "the hub didn't give pi-env."
	chmod 755 "$work/pi-env"
${trying ? TRY : INSTALL}
}

main "$@"
`;
