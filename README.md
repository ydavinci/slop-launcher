<div align="center">

<img src="docs/slop-icon.png" width="112" alt="">

# Slop Launcher

**One home for all your PC games, with or without a store.**

[![Build](https://github.com/ydavinci/slop-launcher/actions/workflows/build.yml/badge.svg)](https://github.com/ydavinci/slop-launcher/actions/workflows/build.yml)

[Download](https://github.com/ydavinci/slop-launcher/releases/latest) · [Features](#features) · [How it works](#how-it-works) · [Development](#development)

<img src="docs/slop-home.jpg" alt="The library: a large banner of the last played game above a grid of covers">

</div>

Slop Launcher is a Windows app for games that have no launcher of their own: DRM-free installs, GOG offline installers, indie builds, emulators. Pick the folder they are in and they appear with covers, play time, size and save backups. Games installed in Steam join them by themselves.

Everything is stored on your PC. There is no account.

## Install

1. Download `Slop-Launcher-Setup-<version>.exe` from the [latest release](https://github.com/ydavinci/slop-launcher/releases/latest).
2. Run it. The installer is not signed, so Windows may warn about an unknown publisher: choose **More info**, then **Run anyway**.
3. Press **+** next to **Folders** and pick the folder that contains your games. Steam games need no folder.

To update, quit the launcher from its tray icon and run the newer installer. Your library stays, and it also stays if you uninstall.

## Features

### Every game has its page

<img src="docs/slop-game.jpg" alt="A game's page with play time, screenshots and collections">

- **Play**, with your own start arguments or a different program if the launcher picked the wrong one
- **Play time**, sessions, last played and the real size on disk
- **Description, genres and screenshots** from the Steam store, also for games you own elsewhere
- **Achievements** with icons, dates and how rare each one is, also for games you own elsewhere
- **Save backups**: found automatically, backed up with one click and after every session. Restoring first keeps a copy of your current saves, so it can be undone
- **Delete** moves the game to the Recycle Bin. **Remove from library** only hides it and touches no files

### Steam included

- Installed Steam games show up from all of Steam's library folders
- They start through Steam, so overlay, cloud saves and achievements work
- Play time counted by Steam is taken over. With several accounts on the PC, choose whose time counts, or add them all up
- Uninstalling is handed to Steam

### Achievements for every game

- **Steam games** show what you have unlocked, read from Steam's files on your PC. New unlocks are announced in the launcher
- **Other games** get the same list from Steam if they are sold there. They cannot report what you earned, so you tick achievements off yourself
- **Your own**: add achievements to any game, like finishing it without dying
- Hidden achievements stay hidden until you reveal them
- Stats shows your latest unlocks and the games closest to complete

The launcher never unlocks anything on Steam.

### Extensions for single games

Optional additions for one game. Nothing is downloaded until you install one under **Extensions**, and you see beforehand which addresses it uses.

**Warframe**

- **World**: day and night in the open areas, void fissures, sortie, archon hunt, Baro Ki'Teer, alerts and invasions
- **Mastery**: what you have mastered, started and still miss, from your public profile
- **Trades**: platinum, ducats and more over time, and your trade history, through a share link from [AlecaFrame](https://docs.alecaframe.com/)
- **Relics**: which of your relics are worth opening at current prices, through the same link

It never reads the game's memory and never asks for your password.

**Deadlock**

A mod manager with a page of its own in the sidebar:

- **Browse** mods on [GameBanana](https://gamebanana.com/games/20948) by hero, kind or name, see pictures and changes, save some for later, and install with a click
- **Installed**: switch mods on and off, drag them into order, update them, and see which ones change the same files and which one shows
- **Sets** of mods under a name, to switch between with a click
- **Downloads** with progress, a history, and mods from your own PC
- **With mods or vanilla**: also on Deadlock's page. Vanilla pauses the mods of other managers too, and a switch pauses only those

Mods go into a folder of their own, `game\citadel\slop_addons`, and one line in `gameinfo.gi` makes the game look there. To pause other mod managers, their lines are commented out, and come back afterwards. Their files are never changed. Game updates reset `gameinfo.gi`, so start Deadlock from the launcher and it is set up again. Removing the extension removes its mods and undoes the changes.

Before installing, the launcher checks that GameBanana's virus scan cleared the file, that it arrived intact, and that it really is a mod. Only the mod files are unpacked, never programs. Mods marked as adult content are left out unless you turn them on in the settings. Mods packed as rar or 7z need Windows 11.

Valve has no official rules for mods, so you use them at your own risk.

### See where your time went

<img src="docs/slop-stats.jpg" alt="Play time per day over a month">

Play time per week, month and year, your most played games, and a look back at the year:

<img src="docs/slop-review.jpg" alt="The year in review, opening with the covers of all games played">

Day by day history starts when you install the launcher, because Steam only knows totals.

### Make room

<img src="docs/slop-storage.jpg" alt="Storage per drive, with large games not played lately">

What games take up on each drive, and which large ones nobody has played for six months.

### Start a game from anywhere

<img src="docs/slop-quick.png" width="560" alt="The quick launch search with recently played games">

`Ctrl + Shift + Space` opens a small search over whatever you are doing. The launcher waits next to the clock, and can start with Windows.

### And more

- **Collections** for your own groups, and progress: want to play, in progress, finished. Filter by progress and genre
- **Your own look**: search for another cover or background under any name, or upload one
- **Moving covers**: rest the pointer on a game to see a short silent clip, or use your own GIF, WebP, MP4 or WebM
- **Liquid glass** that bends what is behind it, coloured by the game you are looking at. A slider in Settings goes from matte to very liquid. It follows Windows' animation setting and can be turned off

## Shortcuts

| Keys | What it does |
|---|---|
| `Ctrl + Shift + Space` | Quick launch, from anywhere (can be changed in Settings) |
| `Enter` / `Ctrl + Enter` | In quick launch: play / open the game's page |
| `Ctrl + F` | Search the library |
| `Esc` | Back, or close what is open |

## How it works

**Finding games.** Each subfolder of a library folder counts as one game. The launcher scores every program inside: it compares names, size and depth, and skips uninstallers, redistributables and crash handlers. Single games from anywhere can be added with **Add game**.

**Counting play time.** A session lasts as long as the started program runs, or any program from inside the game's folder. That also covers games that start through a small launcher of their own.

**Choosing covers.** The first match wins:

1. Your own image, uploaded or dropped on the cover
2. An image in the game's folder, named `cover`, `folder`, `poster`, `boxart` or similar
3. The Steam store: by number for Steam games, by name for others, and then only if the match is confident
4. [SteamGridDB](https://www.steamgriddb.com), if you add your free API key in Settings
5. A generated tile with the program's icon

**Change cover** lets you search and pick another one at any time. **Change background** does the same for the wide image behind a game's page: it finds Steam's artwork and screenshots, and SteamGridDB's backgrounds if you added a key. A background you chose stays when you change the cover.

**What goes online.** Looking up covers, backgrounds, details and achievements sends the game's name or Steam number to the Steam store, and to SteamGridDB if you added a key. Clips stream from Steam. Both can be turned off in Settings. The list of extensions comes from this repository, and an installed extension contacts only the addresses shown before you install it. Steam's own files are only read, never changed. Game files stay as they are too, except for `gameinfo.gi` when you use the Deadlock extension.

**Where data lives.** `%APPDATA%\Slop Launcher` holds `library.json`, `achievements.json`, covers, icons, extensions and save backups. Your SteamGridDB key is in `library.json` too, so leave it out when you share that file. Accounts you connect to an extension are in `extensions\data`.

## Development

You need Windows and [Node.js](https://nodejs.org) 22 or newer.

```powershell
git clone https://github.com/ydavinci/slop-launcher.git
cd slop-launcher
npm ci
npm start
```

| Command | What it does |
|---|---|
| `npm start` | Runs the app from source. It shares its library with the installed app |
| `npm test` | Unit tests for scanning, Steam, achievements, extensions, mods, sizes, saves and storage |
| `npm run extensions` | Updates the catalogue after a change to an extension |
| `npm run dist` | Builds the installer into `dist\` |
| `npm run smoke` | Starts the built app once with test data and checks that it works |

It is plain JavaScript on Electron: no framework, no bundler, and nothing but Electron at runtime.

```mermaid
flowchart LR
  UI["Window<br>src/renderer"] <-->|preload.js| Main["main.js<br>library and settings"]
  Quick["Quick launch and tray<br>desktop.js"] <--> Main
  Main --> Scanner["scanner.js<br>finds games"]
  Main --> Steam["steam.js<br>reads Steam"]
  Main --> Ach["achievements.js<br>lists and unlocks"]
  Main --> Ext["extensions.js<br>installs and limits extensions"]
  Main --> Mods["mods.js<br>downloads, checks, installs and orders mods"]
  Main --> Tracker["tracker.js<br>play time"]
  Main --> Saves["saves.js<br>backups"]
  Main --> Online["covers.js, info.js<br>covers and details"]
  Main --> Store[("store.js<br>library.json")]
```

<details>
<summary><b>Files in the renderer</b></summary>

| File | Role |
|---|---|
| `app.js` | Library, game page, settings and dialogs |
| `insights.js` | Stats, year in review, storage, collections and screenshots |
| `achievements.js` | Achievements on the game page and in Stats, and the unlock banner |
| `extensions.js` | The Extensions page, and the bridge to an extension's page |
| `kit/` | What every extension gets: the launcher's look and `Slop`, its way to ask for things |
| `quick.js` | The quick launch window |
| `glass.js` | Liquid glass: a bend map per control, used in an SVG `backdrop-filter`, with the optics of the system material |
| `ambient.js` | Background and accent colour, taken from the current game's artwork |
| `motion.js` | Updates the page in place, and holds springs and transitions |
| `preview.js` | Moving covers |

</details>

### Writing an extension

An extension is a folder in [`extensions`](extensions) with an `index.html` and an `extension.json`. The page shows up on the page of its game and runs in a sandboxed frame: no access to files, the library or the network. It asks the launcher through `Slop` (see [`kit.js`](src/renderer/kit/kit.js)), which allows only what `extension.json` lists:

| Field | Meaning |
|---|---|
| `appids` | Steam numbers of the games it belongs to |
| `connect` | Addresses it may read |
| `images` | Addresses it may show pictures from |
| `links` | Addresses it may open in the browser, after a click |
| `programs` | Start menu entries it may start, after a click |
| `page` | A second page with an entry in the sidebar: `{ "label": "…", "file": "….html" }`. With `<html class="full">` it fills the window and scrolls by itself |
| `mods` | Steam number of the game whose mods it may manage, after a click. Only Deadlock, `1422450` |
| `api` | Version of this interface it needs. The launcher offers `2`, which `mods` and `page` need |

When run from source, the launcher takes extensions from this folder. Raise `version` and run `npm run extensions` after a change. Launchers in use offer the update once it is on `main`.

### Pipelines

| Workflow | Runs on | What it does |
|---|---|---|
| [Build](.github/workflows/build.yml) | Pushes to `main`, pull requests, or by hand | Tests, builds the installer, starts the packaged app once, and keeps the installer as a download for 14 days |
| [Release](.github/workflows/release.yml) | Version tags such as `v1.2.0` | Runs Build, then publishes the installer and its SHA-256 checksum as a release |

To publish a new version:

```powershell
npm version minor
git push --follow-tags
```

`npm version` raises the number in `package.json`, commits it and creates the matching tag. Use `patch` for fixes. A tag that does not match `package.json` stops the release.

## Credits

The typeface is [Inter](https://rsms.me/inter/), bundled under the [SIL Open Font License](src/renderer/fonts/Inter-LICENSE.txt). Game artwork in the screenshots belongs to its publishers, and the play times shown are made up. This project is not affiliated with Valve, Steam or SteamGridDB, nor with Digital Extremes, AlecaFrame or GameBanana. World data comes from Warframe, item data from [WFCD](https://github.com/WFCD), prices from [warframe.market](https://warframe.market), Deadlock mods from [GameBanana](https://gamebanana.com).
