# Use it

You have a hub, or [set one up](run-a-hub.md) first. In this guide it is at `hub.example.com`.

- [Connect a Pi](#connect-a-pi)
- [Put it on your phone](#put-it-on-your-phone)
- [Let others in](#let-others-in)
- [Publish a page](#publish-a-page)
- [Add a computer without a Pi](#add-a-computer-without-a-pi)
- [Open a dev server](#open-a-dev-server)

**Settings** below is the gear at the bottom left of a Pi. If you don't see it, open **Coding** first.

## Connect a Pi

The Pi needs version 1.12 or newer. Its computer needs Git and npm, also where you use Pi's Mac app.

1. In **Settings → Plugins**, choose **Add plugin** and enter `git:github.com/isroilova/gangway`.
2. In **Settings → Gangway**, enter your hub's address and a name for this Pi. The name becomes its address and that stays, so keep it short: `Mac` gets
   `mac.example.com`.
3. Press **Connect**, then **Open the hub**. If the hub shows the same code, approve it.

The Pi is in your hub's list now. When you open it there, the menu with its name at the top leads to your other Pis.

The Pi works where it did before too, also while the hub is away. At that local address and in the Mac app, a link to your hub is in the menu's place. The app opens it in
your browser.

## Put it on your phone

Open your hub in the phone's browser and add it to the home screen: **Share → Add to Home Screen** on an iPhone, **Install app** in Chrome. It is one app for all your
Pis, and opens where you left it.

**For notifications,** install the plugin [Pager](https://github.com/IsroilovA/pi-roam-pager) on each Pi. In the app, open your settings in that Pi (your name at the top),
**Notifications**, and turn on **Notifications on this device**. They start with the Pi's name, and a tap opens that Pi in the app. This works in Chrome on a computer. Phones
are untested, iPhones above all: they need iOS 18.4. Signing out at the hub turns them off in that browser, and you turn them on again
once you are back.

## Let others in

Open **Share** of a session, a project or all of Pi, press **Create link**, choose their role, and send them the link. They open it, choose **Continue**, type
their name, and are in. They see only what you shared.

- **For one person, set Options → Uses to One use.** Whoever opens the link first is in. Without that, anyone who gets it can use it for a day, as often as they like.
- **They are in with that one browser.** If they sign out there, they need a new link. With **Continue with email** they can use all their devices.
- **Whoever may write to an agent can do what the agent can do,** on its computer and on every computer at your hub.
- **To remove someone,** open **Settings → Gangway → People**. It lists everyone who came in, by name, and email if they gave one. A link that still works lets them in again, so revoke
  it in **Share** too. Only **Remove** takes their roles away: if you just end their sign-ins, they come back with their old roles by such a link.

If the Pi is signed in to Radius with remote access on, its links lead to Radius and not to your hub.

## Publish a page

Ask an agent to publish a report, a small site or any folder with an `index.html`. You get a link that works while the Pi is off too.

- **Only you can open it.** Ask for a public page, and anyone with the link can.
- **Its link can't be guessed,** unless you ask for a name: with the name `report` it is at `report.example.com`. Ask for another name later and the page moves there. The old link
  then stops.
- **Pages** at your hub lists them all. There you make one public or private, or delete it. A page stays when you remove its Pi.
- **Agents can list and delete all pages of their Pi.** If guests may write to an agent, switch that off for it: **Settings → Agent tools → Published pages**.

A file can have 50 MB, and a page 90 MB and 1000 files. There is room for 200 pages and 2 GB in all.

## Add a computer without a Pi

A Mac or a Linux computer. Your Pis can then run commands and edit files there.

1. At the hub, open **Computers → Add a computer**.
2. On that computer, log in as the user your Pis should work as, and paste the command into a terminal.
3. In a Pi, make a new project and choose a folder on that computer.

**Everything this user can do, others can then do too:** whoever controls the hub, all your Pis, the agents of every session, whoever writes to those agents, and in Pi
every **Editor** of any place. In a place's settings you can switch the computer off there.

The command installs `pi-env`, Pi's own program for this, in `~/.gangway/pi-env`. It starts with the computer and opens no ports. If the computer is at Radius already, it stays
there too.

- **To update it,** get a new command at the hub and run that on the same computer.
- **To remove it,** remove the computer at the hub. Then uninstall `pi-env` there:

  ```sh
  ~/.gangway/pi-env/bin/pi-env uninstall --state ~/.gangway/pi-env
  ```

**To let agents use the screen,** add the plugin [pi-roam-computer-use](https://github.com/badlogic/pi-roam-computer-use) to your Pi. On a Mac, turn on *Accessibility* and *Screen &
System Audio Recording* in **System Settings → Privacy & Security**, once: for **Pi Roam** if that Mac has the app, else for **pi-env**.

## Open a dev server

Ask an agent to forward a port, or do it yourself in **Settings → Agent tools → Port forwards**. The dev server gets an address that only you can open. This works for the Pi's own
computer and for those you added.

If the Pi is signed in to Radius with remote access on, Radius forwards the ports of the Pi's own computer instead.
