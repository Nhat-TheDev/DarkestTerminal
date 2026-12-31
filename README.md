# Darkest Terminal

```
   █████   ████  █████  ██  ██ ██████  █████ ██████
   ██  ██ ██  ██ ██  ██ ██ ██  ██     ██       ██
   ██  ██ ██████ █████  ████   █████   ████    ██
   ██  ██ ██  ██ ██ ██  ██ ██  ██         ██   ██
   █████  ██  ██ ██  ██ ██  ██ ██████ █████    ██

██████ ██████ █████  ██    ██ ██ ██    ██  ████  ██
  ██   ██     ██  ██ ███  ███ ██ ███   ██ ██  ██ ██
  ██   █████  █████  ██ ██ ██ ██ ██ ██ ██ ██████ ██
  ██   ██     ██ ██  ██    ██ ██ ██   ███ ██  ██ ██
  ██   ██████ ██  ██ ██    ██ ██ ██    ██ ██  ██ ██████
```

*A dungeon doesn't care that your only monitor is a terminal window.*

[![Tests](https://github.com/Nhat-TheDev/DarkestTerminal/actions/workflows/darkest-terminal-test.yml/badge.svg)](https://github.com/Nhat-TheDev/DarkestTerminal/actions/workflows/darkest-terminal-test.yml)
[![Verify Build](https://github.com/Nhat-TheDev/DarkestTerminal/actions/workflows/verify-build.yml/badge.svg)](https://github.com/Nhat-TheDev/DarkestTerminal/actions/workflows/verify-build.yml)
[![npm version](https://img.shields.io/npm/v/darkest-terminal.svg?color=cb3837&logo=npm)](https://www.npmjs.com/package/darkest-terminal)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm--Noncommercial--1.0.0-blue.svg)](./LICENSE)
![Runtime: Bun](https://img.shields.io/badge/runtime-Bun-fbf0df?logo=bun&logoColor=000)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
[![Random Play](https://github.com/Nhat-TheDev/DarkestTerminal/actions/workflows/random-play.yml/badge.svg)](https://github.com/Nhat-TheDev/DarkestTerminal/actions/workflows/random-play.yml)
[![npm downloads](https://img.shields.io/npm/dm/darkest-terminal.svg?color=cb3837&logo=npm)](https://www.npmjs.com/package/darkest-terminal)
![Platform: macOS | Windows](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey)

## 📖 Introduction

**Darkest Terminal** is a roguelike dungeon crawler that runs entirely in your
terminal — no graphics card, no window manager, just you, a keyboard, and a
dungeon that goes as deep as you dare.

Pick 4 characters from a roster of 15 classes and lead them down an endless,
procedurally generated dungeon. Every floor is freshly built, every branch
eventually leads back to a guarded boss room, and every fight is turn-based —
command your whole party, then watch the round play out in speed order. Death
is permanent: when your party falls, the run is over. Manage
hunger and fear alongside HP and MP, gear up on items and permanent
Artifacts, spend the coin you loot on gambles and favors from strange
wanderers, and see how far down you can get.

Browse the [Darkest Terminal Wiki](https://nhat-thedev.github.io/DarkestTerminal/) for a first-run guide, hero and monster stats, gear, and dungeon encounters.

![Title screen — the menu with Start and Continue](./docs/images/title-screen.svg)
![Battlefield in a guard fight — the party facing an Elite, with the header, party panel, monster list, and the log beside the battlefield](./docs/images/battlefield-combat.svg)

## 🚀 Installation

The easiest way — no installation required, works on macOS and Windows
(downloads a self-contained binary the first time you run it):

```bash
npx darkest-terminal
```

Running from source (needs [Bun](https://bun.sh)):

```bash
bun install
bun run start
```

It plays best in a terminal of at least 150×70; 150×45 is the smallest it fits.

## 🎮 How to Play

**Starting up.** You'll first see the title (splash) screen — press any key
to reach the menu, then choose **Start** or **Continue** (Continue only
shows up once you have a save). Start asks for a save slot, then takes you to
the party select screen.

**Building your party.** Pick 4 different classes from the 15-class roster.
Browse them with **←/→** — each page shows a class's stats, passive and
opening skills — and press **Enter** to recruit one; **Esc** takes back the
last pick. Each class plays differently, so a mix of roles (a tank, some
damage, some support) will serve you better than four of the same idea.

![Party select — browsing the 15-class roster one class at a time](./docs/images/party-select.svg)

**Picking abilities.** Each recruit gets one ability pick right after you
choose them. A save slot's first run offers the common abilities; later runs
offer what the slot has held on to, or you can skip. These carry over between
runs, unlike anything else tied to a save.

![Ability select — choosing a permanent ability for a recruit right after picking the class](./docs/images/ability-select.svg)

**The way in.** Once the party is set, the run opens at the mouth of the cave,
where a Gatekeeper asks for a toll before floor 1 and hands you a map of the
ways ahead.

![The Gatekeeper — the opening scene at the cave mouth, with a choice to leave the toll or keep the coins](./docs/images/gatekeeper.svg)

**Controls.** Everything in the game is driven by a **number** key — moving
between rooms, choosing skills/items, picking targets, rest-room choices,
event choices. After a round of combat resolves, the log plays back what
happened one line at a time (press any key to skip straight to the end),
then press any key again to move on. Use **↑/↓** to scroll back through the
combat log and **l** to open the full run log. **b** shows your party,
**p** the floor map, **v** the monsters you've met, **m** your Memory (the
abilities your slot holds) and **j** your Journal; the footer always lists
the keys that work on the current screen. **q** opens the pause menu
(save, or save and exit), **s** quicksaves, and **Ctrl+C** quits. The run
also saves itself after every action, so quitting never loses progress.

![Skill select — a fight's first round, with the party's skills listed under the Dungeon panel](./docs/images/skill-select.svg)

![Room cleared — coins/satiety in the header, satiety drain and coins earned in the log](./docs/images/room-cleared.svg)

**The loop.** Move from room to room, fight whatever's guarding the way,
collect coins/items/Artifacts, rest at a campfire when you find one, and keep
your party's Fear and Satiety in check between fights. Clear the guarded room
at the end of a floor and the next floor generates immediately. The dungeon
keeps going; how deep you push before your party doesn't make it back is up
to you.

![Floor map — the floor's branching paths drawn on the Battlefield while choosing the next room](./docs/images/floor-map.svg)

![Rest room — the party at a campfire, choosing to eat, talk, trade, or press on](./docs/images/rest-room.svg)

## ✨ Features

- **A dungeon that keeps going** — floors are generated as you descend, so no
  two runs look the same.
- **15 classes, a party of 4** — Knight, Mage, Rogue, Acolyte, Viking, Plague
  Doctor, Archer, Ninja, Summoner, Jester, Paladin, Warlock, Bard, Clockmaker, and Druid. Each plays differently.
- **Turn-based tactical combat** — command your party, then watch the round
  play out.
- **A real bestiary** — dozens of monsters, plus dedicated Elite/Boss guards
  waiting at the end of every floor.
- **Know what you face** — a full floor map, and a record of every monster
  your save has fought: its weaknesses, its skills, what it is doing now.
- **Fear & Satiety** — two survival stats running alongside HP/MP, and they
  will turn on you if you're not careful.
- **Faith and four religions** — a torch that burns down as you descend, and
  temples that ask for blood to keep it lit.
- **True permadeath.** The dead stay dead, and when the party falls the run
  is over.
- **Leveling 1-100** — grow your party as you descend.
- **Items & permanent Artifacts** — gear up, and make some hard calls about
  what to keep.

  ![Artifact decision — equip/discard choice shown right after picking up an Artifact](./docs/images/artifact-decision.svg)

- **Cursed Coins** — a currency to spend, gamble, or trade away.
- **Event rooms with real narrative** — random encounters, some of them tied
  to faces you'll see again.

  ![Event room — a Cursed Shrine holding out a cursed Artifact, to accept or decline](./docs/images/event-room.svg)

- **A journal that outlives the party** — piece together what the dungeon
  shows you, run after run, in the party's own words.
- **Save & continue** — pick up a run later from a list of your saves.
- **Pixel art rendered directly in the terminal** — every character and
  monster is hand-drawn pixel art, composited straight into your terminal
  window as colored character cells.

## 📚 For developers

**[`docs/developer-guide.md`](./docs/developer-guide.md)** is the entry point
for understanding how the game is built: architecture, data files, code
layout, and how to run the test suite.
