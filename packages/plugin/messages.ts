// Every text of the plugin that people read.

import { gangwayPlugin } from "./plugin.ts";

export const messages = gangwayPlugin.messages({
	en: {
		title: "Gangway",
		tickManage: "Manage",
		signedInThrough: "Gangway",

		intro: "Open this Pi from any browser, through your own hub. Whoever controls the hub controls this Pi.",
		ownerOnly: "Only an owner of this Pi can connect or disconnect it.",
		hub: "Hub address",
		name: "This Pi's name",
		nameHint: "Its address is made from this name and stays. Keep it short, such as Mac.",
		connect: "Connect",

		pairingHint: (hub: string) => `Approve this Pi at ${hub}, if it shows the same code.`,
		code: "Code",
		approve: "Open the hub",
		cancel: "Cancel",

		connectedTo: "Hub",
		address: "Address",
		status: "Status",
		online: "Online",
		connecting: "Connecting…",
		offline: "Offline, trying again",
		unknown: "Removed at the hub. Disconnect, then connect again.",
		mismatched: "Different versions. Update Gangway here and at the hub.",
		replaced: "Another copy of this Pi is connected instead.",
		disconnect: "Disconnect",
		disconnectTitle: "Disconnect from the hub?",
		disconnectText: "This Pi closes wherever it is open through the hub, for guests too. Here it keeps working.",

		people: "People",
		noEmail: "No email",
		onlyHere: "This browser only",
		onlyHereNote: "If you sign out, you need a new link to come back.",
		remove: "Remove",
		removeOf: (name: string) => `Remove ${name}`,
		removeTitle: (name: string) => `Remove ${name}?`,
		removeText:
			"They are signed out of this Pi on all devices and lose their roles. A link that still works lets them in again: revoke it in Share.",

		pages: "Published pages",
		pagesNote: "Agents can publish files as web pages at your hub.",
		pagesHidden: "Disabled here: agents here and below get no tools for published pages.",
		pagesPublish: "Publish and change pages",
		pagesPublishLine: "Pages are private unless someone asks for a public one.",
		pagesList: "List pages",
		pagesDelete: "Delete pages",

		switchPi: "Switch Pi",
		switchFrom: (name: string) => `${name}, switch Pi`,
		yourPis: "Your Pis",
		offlineShort: "Offline",

		machine: "Gangway",
		machineNote: "Rename or remove this computer at your hub. Changes made here don't last.",
		ready: "Ready",
		notReached: "Unavailable",
		computers: "Computers",
		computersOpen: "Add or remove",
		machineOffline: "This computer is offline. It may be asleep.",
		machineRemoved: "This computer was removed at the hub.",
		machineFailed: "Can't reach this computer. Try again in a moment.",

		noPublic: "Gangway can't make this link public. Forward the port without that.",
		noForward: "This port isn't forwarded any more.",
		ownPort: "This is Pi's own port. Open Pi through your hub instead.",
		tooManyForwards: "50 ports are forwarded already. Close one first.",

		badHub: "Enter your hub's address, such as https://hub.example.com.",
		badName: "Enter a name of up to 60 characters.",
		connectedAlready: "This Pi is already connected. Disconnect it first.",
		unreachable: "Nothing answers at this address. Check it, and that the hub is running.",
		hubGone: "Can't reach the hub. Try again in a moment.",
		noHub: "There is no Gangway hub at this address, or it needs an update.",
		tooManyTries: "Too many tries. Try again in a minute.",
		notKept: "This Pi couldn't save the connection. Remove it at the hub, then connect again.",
		notApproved: "The code expired. Connect again for a new one.",
	},
});
