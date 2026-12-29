# Blueprint Foundry

**A Satisfactory blueprint designer.** Build and change [Satisfactory](https://www.satisfactorygame.com/) blueprints outside the game, then save them back for the game to load. The aim is to match the game's own Blueprint Designer 1:1: how parts snap, what is refused, how building feels and how it all looks.

> **An unofficial fan project, made out of pure love for the game.** Satisfactory and all of its art, sounds, names and data belong to **Coffee Stain Studios**, who neither made nor endorse this. It isn't for sale and is never meant to make money. See [Credits](#credits).
>
> **You're welcome to fork it and carry on.** This is an initial idea to share with the community. See [Fork it](#fork-it).

[![The start of the showcase: a four-way crossing made by the railroad kit, with a train on it](showcase/picture.jpg)](https://the-profaned.github.io/Blueprint-Foundry/)

**[Open the showcase](https://the-profaned.github.io/Blueprint-Foundry/)** in your browser to try what the designer can do. There is nothing to install.

<!-- A video in the README: open this file for editing on github.com and drag a video of up to 10 MB onto the empty line below. The picture under it can then go. -->

[![The rail kits demo: a picture from the video with a play sign](showcase/video.jpg)](https://the-profaned.github.io/Blueprint-Foundry/#video)

**[Watch the one-minute video](https://the-profaned.github.io/Blueprint-Foundry/#video)** of the program making a railroad kit from one straight.

## What it does

- **Opens and saves the game's own files.** Start a new blueprint or open one of yours, change it and save it into the game's folder. A blueprint that wasn't changed is saved the same to the byte, and files that get replaced are backed up first.
- **Builds by the game's rules.** Snapping, clearance, build modes, zoop, nudging, belts, lifts, pipes, hypertubes, railways, power lines and beams follow Satisfactory 1.2. A part that doesn't fit says why.
- **Sets up what you build.** Recipes and paint, and in the Unreal version also clock speeds, signs, smart splitters, switches, lights and stations.
- **Changes a whole design at once.** Swap belts, pipes and poles for another Mk., change every recipe of a kind of machine, mirror a design, or repeat it in a row with its belts, pipes and power lines joined.
- **Tests how blueprints link up.** Check whether a second blueprint would connect to the open one, or place finished ones side by side in an open area and see which ends join.
- **Makes a railroad kit from one straight.** Draw one straight piece of railway in your own style and get turns, hills, turns on hills, splits, mergers, T junctions and four-way crossings to match. From a dual straight you can also make right-hand exits, merges and a matching single-track kit. [How the kit works](docs/railroad-kit.md).
- **Builds one-way and two-way road kits.** Open a straight road made of foundations in the Unreal designer and press K. [How to make a road kit](docs/road-kit.md).

There are two versions, which share the same code for files, rules and editing. The programs themselves still go by the name Blueprint Designer.

| | Unreal version | Web editor and its Windows app |
| --- | --- | --- |
| What it is | The main one. You walk and fly through the designer and build with the game's usual keys, or a controller | A lighter 3D editor that you use with the mouse and a panel |
| Whole-design tools | Yes | Yes |
| Link check, open area, railroad kit | Yes | No |
| Runs on | Windows | Any modern browser, or as a Windows app |

### How close it is

The game has loaded and built all six of our test blueprints, which cover machines, belts, lifts, pipes, power and railways. Railroad kit pieces have been joined in the game too. Most single rules haven't been tried there one by one, so keep your original and try an edited blueprint in the game before you count on it.

What is missing, different or built on a guess is listed openly in [what still differs from Satisfactory](docs/differences.md). Custom colors aren't supported yet, and anything that needs a running world, such as moving items or live power, is left out on purpose.

## Showcase

**[Open it in your browser](https://the-profaned.github.io/Blueprint-Foundry/).** Lay a line from the real pieces of a railroad kit and watch a train drive it, see what the tools for whole designs make of a small smelter row, and move a part around to learn where it fits and why not. The page also says what has been tried in the game and what hasn't.

[![Laying a line in the showcase, with the pieces to choose from](showcase/picture-kit.jpg)](https://the-profaned.github.io/Blueprint-Foundry/)

To keep it on your computer, open [docs/index.html](docs/index.html), press GitHub's download button and double-click the file. All of the page is in that one file, so it works without the internet, only with a plainer font and without the video.

Apart from the video, its shapes are our own simple drawings, and the pieces and answers come from the program itself. To change the page, edit it in [showcase](showcase), where `npm run showcase` opens it. Then `npm run build:showcase` writes the one file again. After a change to the kit, the tools or the rules, run `npm run build:showcase-data` first.

## The game's art comes from your own copy

This repository holds no model, texture, icon or sound files from Satisfactory, and neither do the programs built from it. Its demo video, and the pictures taken from it, show the program with the game's art on the screen, which stays the work of Coffee Stain Studios. The Unreal version draws parts with the game's real art only from files that you export from your own installed copy, and they stay on your computer. Without them, parts are plain shapes. The descriptions of parts are read from your installed game too. The export only reads the game's folder and changes nothing in it.

What the repository does hold is facts about the game, needed to write files that it accepts: the names, sizes, costs, recipes and connection points of its parts, read from the game's data. It also has a few small blueprints as samples for the tests: three saved in the game, and four made for this repository from single parts that the game saved. All of that is Coffee Stain Studios' work too.

The exported files must never be added here or passed on. [Models and icons from your own computer](docs/look-and-feel.md#models-and-icons-from-your-own-computer) says how the folder is laid out, and [the sound export](tools/sounds/README.md) does the same for sounds. The model export still has fixed folders written into it, so expect to change those.

## Unreal version

Needs Windows, Node 22, Unreal Engine 5.9, Visual Studio 2022's C++ tools and the .NET Framework 4.8 Developer Pack.

```
npm install
npm run build:unreal-helper
node unreal/package.mjs "<output folder>" --shortcut
```

The last line makes a program that runs without the Unreal editor and puts a shortcut on the desktop. [unreal/README.md](unreal/README.md) has the rest: running it from the editor, checking it, and how it is put together.

The keys are the game's own where it has one, and can be changed under Settings. These are the most useful to start with:

| Key | Action |
| --- | --- |
| O | Your blueprints, and the open area |
| Q, N | Build menu, quick search |
| R | Next build mode, hold for the list |
| E | Set up what you look at. With a part in hand: a similar one |
| F | Dismantle |
| X | Customizer |
| H, then arrows, Page Up, Page Down | Lock the hologram and nudge it |
| V, then Tab | Select parts, and use the panel for whole designs and the link check |
| K | Rail or road kit from the open blueprint |
| Ctrl+S | Save |
| T | Show or hide the help |

## Web editor

Needs Node 22 or newer.

```
npm install
npm run dev
```

Then open the address it prints.

### Use it

1. Drop a blueprint's `.sbp` and `.sbpcfg` files on the page. The game keeps them in `%LOCALAPPDATA%\FactoryGame\Saved\SaveGames\blueprints\<your world>`.
2. Edit it.
3. Click **Save for the game** and put the two downloaded files in that same folder. The suggested name ends in "(edited)", so your original stays as it is.

| Key | Action |
| --- | --- |
| Click, Ctrl+click | Select one part, or add to the selection |
| Arrows, Page Up, Page Down | Move by the chosen step |
| R, Shift+R | Turn |
| M | While drawing a belt, lift, pipe, hypertube or beam: next build mode, by the game's names. Lifts have Default and Reversed |
| Ctrl | While drawing a railway: keep it straight |
| G, T | Show the move or turn handle |
| Ctrl+D, Delete | Copy, delete |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| F | Fit the selection, or everything, in view |
| Ctrl+A, Esc | Select all, stop or deselect |

Power lines follow the parts they connect. If only one side of a belt, pipe or rail joint moves, the joint comes apart.

To draw a belt, lift, pipe, hypertube, rail or power line, pick it from the list and click where it starts and ends. Green squares mark the free connectors. Belts, pipes, hypertubes and rails carry on from a loose end until you press Esc.

**New** starts an empty blueprint. With nothing selected, the right-hand panel shows the blueprint's description, designer size, colour and icon.

### As a Windows app

The same editor as a Windows program. It lists the blueprints in the game's own folder and saves straight back to it. If a blueprint already exists it asks before replacing it, and keeps the old files in `%APPDATA%\Blueprint Designer\backups`.

```
npm install
cd desktop
npm install
npm start          # build and run
npm run package    # build the installer into desktop/release
```

The installer isn't signed, so Windows shows a warning the first time. Build it on Windows, or elsewhere with Wine installed.

## Change a whole design

Both versions have a panel with tools that act on the selected parts, or on everything when nothing is selected:

- **Tiers:** give belts, lifts, pipes, pumps, power poles and wall outlets another Mk. Machines and storage containers have no such swap.
- **Recipes:** set the recipe of every machine of a kind. The machine's slots are emptied to match.
- **Mirror:** turn the design over, or add a mirrored copy beside it. The game can't mirror a part whose two sides differ, such as a refinery. The panel names those parts and changes nothing, unless you choose to go on without them.
- **Repeat:** add copies in a row. Belts, pipes and power lines are carried on from one copy to the next. It stops at the first copy the game's rules would refuse.

## How it is built

| Folder | What it holds |
| --- | --- |
| `src/blueprint` | Reads and writes the game's files |
| `src/catalog` | What each part is: name, size, cost, connections. Made from the game's data by [tools/catalog](tools/catalog/README.md) |
| `src/rules` | Snapping and placement checks, explained in [docs/building-rules.md](docs/building-rules.md) |
| `src/feel` | The game's controls, flight and holograms, explained in [docs/look-and-feel.md](docs/look-and-feel.md) |
| `src/augment` | Tools that change a whole design: tiers, recipes, mirror, repeat |
| `src/railkit` | Makes the railroad kit from one straight, explained in [docs/railroad-kit.md](docs/railroad-kit.md) |
| `src/filecheck` | A checker that judges saved files as if the game had written them, explained in [docs/saved-files.md](docs/saved-files.md) |
| `src/editor` | The web editor: 3D view, editing, undo, saving |
| `src/desktop`, `desktop` | The web editor as a Windows app |
| `unreal` | The Unreal version, and in `unreal/helper` the program through which it uses the code above |
| `showcase` | The page that shows what the designer can do, and in `showcase/data` what makes its data. It is built into `docs/index.html`, which GitHub Pages shows |
| `tools` | Scripts that read an installed copy of the game |

New parts are copied from saved ones (those in the samples in `src/blueprint/fixtures`, plus any you open) where possible, so the game gets data in the form it wrote itself. Other parts are made from the game's class data.

`npm test` runs the tests, and `npm run build` type checks and builds the web editor to `dist/`.

## Fork it

This was just an initial idea, meant to be shared with the community. Everyone is welcome to fork the project, continue work on it and take it further. There is no need to ask first, as long as nobody makes money with it.

[What still differs from Satisfactory](docs/differences.md) is a good place to find something to work on. Please keep two things as they are in your fork: the [credit to Coffee Stain Studios](#credits), and the game's own files out of it.

### License

Our own work here is under the [PolyForm Noncommercial License 1.0.0](LICENSE.md): use it, change it and share it for anything that isn't commercial, and pass the license and its two notices on with it. The game and everything that comes from it, such as the names, costs and recipes of its parts, belong to Coffee Stain Studios. The license doesn't cover those, and we can't give anyone rights to them.

## Credits

**All credit for Satisfactory goes to [Coffee Stain Studios](https://www.coffeestainstudios.com/)**, who made it, and to Coffee Stain Publishing, who publish it. Every building, model, texture, icon, sound, name, description, recipe and number from the game that this program shows or uses is their work and belongs to them. So does the Blueprint Designer that this program tries to match. We claim none of it.

Coffee Stain, Satisfactory and the Satisfactory logo are trademarks or registered trademarks of Coffee Stain Studios AB.

This is an unofficial fan project. It isn't made, endorsed, sponsored or supported by Coffee Stain Studios, so please don't take problems with it to them.

**It is a product of pure love for the game and is never meant to be a form of monetization.** It isn't sold, has no ads and asks for no donations. If you like what you see here, [buy Satisfactory](https://www.satisfactorygame.com/) and support the people who made it.

Thanks also to those whose work this one stands on:

- The [Satisfactory Wiki](https://satisfactory.wiki.gg/) and its writers, for many of the building rules
- The Satisfactory modding community, for the public headers and files that show how parts are placed
- [satisfactory-file-parser](https://github.com/etothepii4/satisfactory-file-parser), which reads and writes the blueprint files
- [CUE4Parse](https://github.com/FabianFG/CUE4Parse), which reads the installed game's files for the export
- [Unreal Engine](https://www.unrealengine.com/), [three.js](https://threejs.org/), [Electron](https://www.electronjs.org/) and [fflate](https://github.com/101arrowz/fflate)
