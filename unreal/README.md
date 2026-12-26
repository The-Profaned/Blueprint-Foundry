# Unreal version

The designer in Unreal Engine 5.9. The game itself uses 5.6.1. That doesn't matter for loading,
because the models are exported files, but the lighting can look a little different.

Unreal does the picture, the movement and the input. Reading, writing, the building rules and the
editing are the same tested TypeScript as the web editor. They run in a helper that Unreal starts and
talks to. That keeps a file that wasn't changed the same to the byte.

## Build and check

Needs Node 22, Unreal Engine 5.9, Visual Studio 2022's C++ tools and the .NET Framework 4.8 Developer
Pack. In the repository's folder:

```
npm install
npm run build:unreal-helper
node unreal/check.mjs
```

The last one builds the C++ and then plays through placing, dismantling, the tools for whole designs and
saving on a copy of a sample blueprint, with real key presses and clicks and without a window. It takes about a minute, or a few the
first time. It leaves pictures and a log in `unreal/Saved/Check`, and fails if a step didn't work or
if the saved copy isn't the same as the original. Name samples from `src/blueprint/fixtures` to use
others; they run two at a time. Only some have a power line, such as `Smelter row`, to picture one
following a machine that is moved (`8-moving`). `UE_ROOT` says where the engine is, if it isn't in `~/Epic Games/UE_5.9`.

`node unreal/screens.mjs` plays the scripts in `unreal/checks` through the menus and screens, after a build. It leaves out `deleting`, which moves files of its own to the Recycle Bin, unless you name it.
Name scripts to play only those. A script has one step on each line, such as `click Menu.Search` or
`shot search`; `ScreensCheck.cpp` and `HandsCheck.cpp` have them all, and the names are the `Tag`s of the widgets. The person's
blueprints and hotbar stay out of it. Pictures and logs go to `unreal/Saved/Check/screens`.

To use the designer, open `BlueprintDesigner.uproject` and press Play, or run
`UnrealEditor.exe BlueprintDesigner.uproject -game -Blueprint=<file.sbp>`.

To make a program that runs without the editor, and try it the same way:

```
node unreal/package.mjs "<output folder>" --shortcut
node unreal/check.mjs --app "<output folder>/BlueprintDesigner.exe"
node unreal/screens.mjs --app "<output folder>/BlueprintDesigner.exe"
```

## How the helper is called

Unreal starts `node helper/dist/helper.mjs <models folder>` and writes one JSON object per line to it. Each gets one
line back, in order. [helper/README.md](helper/README.md) describes every call. Unreal keeps no
blueprint of its own: it draws what the replies say.

`UPartView::ShowGhosts` draws the hologram of any reply that has `ghosts`, `state` and `shapes`.
`clearance` lists the boxes around it and the buildings near it. `targets` is a flat list of x, y, z to mark: the connectors to click next. `UPartView::Highlight` shows
placed parts in a hologram color.

Bent pieces become spline meshes, as in the game, so a material needs "Used with Spline Meshes" to show
on belts, pipes, rails and wires. `src/editor/pieces.ts` works out the pieces, for the web editor too.

`helper/lines.ts` draws belts, lifts, pipes, hypertubes, rails, power lines and beams. `Line.for` gives
nothing for a part that is placed as a whole. `look` says what the hologram is for where the player
points, and `click` sets an end or builds the line. It picks the connector itself from the ray.

## The screens

`FDesignerScreens` has everything that is drawn over the room, and decides what gets the keys and the mouse.
What can be built, the mode and the hotbar stay in the helper: the screens show `UBuildHands::Get()` and call
its functions. `ScreenStyle.h` has the colours, sizes and pictures that they all share. The look is our own,
so don't copy the game's menus.

The person can choose other keys. All code still reads the usual ones, such as `EKeys::Q` for the build menu, because
`Screens/PlayKeys.*` turns the chosen key into the usual one before Slate or the player sees it. A new key needs a row in
`FPlayKeys::Actions`. An action that has Ctrl or Alt from the start, such as undoing, has a key of its own in `Shortcuts`
(`PlaySettings.h`), and the code asks for that one instead of Ctrl and Z. Words on screen that name a key come from `FPlayKeys::Say` or `Shown`.
A controller's buttons become those same keys there, by the table in `Screens/PadActions.cpp`, and its left stick moves the
cursor in menus. Words that name a button come from `FPlayKeys::Button`.
`SPadKeyboard` types with it in any Slate text field that it clicks, so a new field needs nothing for that. `Rumble.*` shakes it.

`SKitScreen` (K) turns the open blueprint, a straight piece of railroad, into a kit of turns, hills, splits and mergers. The game has
nothing like it. The helper makes the pieces, all of them again each time the screen opens, so after a change to the straight K and
Ctrl+S are enough. The list has about 170 pieces in groups that fold, and a search. `FKitView` shows a piece with the same `UPartView` as the room, and hides the
open blueprint until the screen closes. [docs/railroad-kit.md](../docs/railroad-kit.md) has what the pieces are.

## How parts get their look

`UGameModels` reads the game's own meshes, compressed textures and material settings from `LooksFolder` in
`Config/DefaultGame.ini`. Its `DrawsOf` gives a part's meshes and materials, and `PaintOf` the numbers for its
swatch and finish. `UPartInstances` draws all parts that look alike in one go. Bent pieces get their paint with
`UGameModels::SetPaint`. Without that folder, parts are drawn from the simpler models folder.

A part has two shapes nobody sees. `UPartSolids` makes one from the game's own boxes and hulls in `hits.json`. It
stops the player, and the pointer hits it (`UPartSolids::Trace`). The pointer hits the other one, the plain shape,
only where the first is missing: at power lines and open doors. The game's settings (`DefaultShapeComplexity`) make every
trace meet these simple shapes, so of a low fence or a sloped railing only the rail counts, as in the game.

`UBuildEffect` lets parts rise when they are built and dissolve when they are dismantled, as in the game. It listens to
`UPartView::OnBuilt` and `OnDismantle`, which opening, undo and redo don't call. A copy of the part plays the effect in
`M_Build` or `M_Dismantle`, and the real part is hidden until it is over. The materials cut the copy by the engine's
clock, from numbers that take the place of its paint, so nothing is moved per frame. How long a part rises depends on
`cost` in the helper's answer, the items that all new parts cost together. `UThrownItems` lets them fly from the player to
the parts, never more than 25 however much is built, and shows the sparks. A group of sparks is one mesh, and `M_Sparks`
moves its corners: `spark.hlsl` has their numbers. Without the game's files at full quality there is no effect.

The materials in `Content/Materials` are our own and hold nothing from the game. They are made from the
`.hlsl` files in `Materials`; after changing one, run the first line, and the second to compare parts
with the game's icons:

```
node unreal/materials.mjs
node unreal/looks.mjs Build_ConstructorMk1 Build_Wall_8x4_01
node unreal/looks.mjs --signs
node unreal/looks.mjs --items
```

The pictures have light like the icons have, not the room's. `-LooksTurn=90` looks at the parts from another
side. Bright metal can still differ, because it mirrors what is around it.

Without power only belts, the large fan and the tarp fence move, so only those have a material that does
(`M_BakedBelt`, `M_BakedMoving`, `M_BakedMaskedMoving`). How the cloth waves is by eye.

`M_Shutter` opens the blades of a hypertube's support or wall hole for whoever comes within 10 m, and turns its lights from
red to green. `AddBlades` in `GameModels.cpp` gives it where each blade's points are, as a second set of coordinates. How far
the blades turn, and how large the waves in a hypertube's glass are, come from the icons. `M_Gauge` draws a valve's dial,
limit and needle. `M_Research` lays out the MAM's screens as photos of the game show them. `M_Charge`, `M_Hexagons` and
`M_Splitter` do the same for the Power Storage's gauge, the Converter's windows and the programmable splitter, after their icons.
`M_Poster` puts the AWESOME Shop's poster together, and `M_Furnace` looks through the Crafting Bench's two windows into a small painted room.
Machines with moving arms come from the export standing as they do while they are off: the first moment of the animation that their
animation blueprint starts with.
`M_BakedBeam` repeats a beam's picture every meter, where the game's material has `isTilableBeam` on.

Three parts have lamps that shine without power: the Portal Potty, the MAM and the Crafting Bench. `lamps` in `parts.json` has
their settings under the engine's own names, and `UGameModels::Light` sets them by those names.

Shaders compile on the first run after `materials.mjs`: until then those parts are missing or gray.

## Where things are

Everything is in `Source/BlueprintDesigner` unless it says otherwise.

| Area | Files |
| --- | --- |
| Core: room, light, files | `DesignerRoom.*`, `DesignerFiles.cpp`, `DesignerCheck.cpp`, `GlbModel.*`, `Glb.h`, `Helper.*`, `BuildSounds.*`, `Config`, `check.mjs`, the project files |
| Building controls | `DesignerPawn.*`, `PlayerMovement.*`, `PartSolids.*`, `BuildHands.*`, `BuildGunView.*`, `HandsCheck.cpp` with `checks/building.txt`, `gun.txt`, `snapping.txt`, `second-click.txt`, `signs.txt`, `elevator.txt`, `dismantling.txt`, `doorway.txt`, `solid.txt`, `start.txt` and `climbing.txt`, `Config/DefaultInput.ini`, `helper/hands.ts`, and `Content/Hologram.uasset` with `make_hologram.py` |
| Menus and hotbar | `Screens/*`, `DesignerGameMode.*`, `PlaySettings.*`, `Rumble.*`, `RecycleBin.*`, `helper/screens.ts`, `helper/deleting.ts`, `helper/hotbars.ts`, `helper/categories.ts`, `helper/worldSave.ts`, `helper/madeUpSave.ts`, `helper/kept.ts`, `screens.mjs` and `checks`, `helper/poles.ts`, `helper/readings.ts` |
| Belts, pipes and wires | `PartView.*`, `MovingDoors.*`, `checks/elevator-doors.txt`, `helper/look.ts`, `helper/lines.ts` and new files, `checks/legs.txt`, `checks/elevator-ride.txt`, `JumpArcs.*`, `JumpPads.*`, `checks/jump-pads.txt`, `TubeRide.*`, `helper/ride.ts`, `checks/hypertubes.txt` |
| Materials, paint, signs and daylight | `Daylight.*`, `GameModels.*`, `PartInstances.*`, `SignPictures.*`, `helper/signs.ts`, `LooksCheck.*`, `GlbMaterial.*`, `BuildEffect.*` and `ThrownItems.*` with `checks/effects.txt`, `Materials`, `Content/Materials`, `materials.mjs`, `looks.mjs`, `Ground.*` |
| Changing whole designs | `DesignTools*`, `DesignPanel*`, `helper/design.ts`, `helper/linking.ts` with `checks/linking.txt`, `helper/area.ts` with `checks/area.txt` |
| Helper | the rest of `helper` |

The models are read from the folder in `Config/DefaultGame.ini`. They belong to the game's developer,
so they must stay out of this repository and out of any packaged build.
