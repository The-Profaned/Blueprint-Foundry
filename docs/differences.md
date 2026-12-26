# What still differs from Satisfactory

Compared on 2026-12-25 with game version 1.2: every buildable part, build mode, key, menu and blueprint setting, and the Blueprint Designer itself.
The Unreal code was only read for this, not run.

Ranked by how often a builder would notice. The numbers stay the same when a line is closed and taken out. "Sure" means the game's files, its public headers, a world save or the wiki say so. "Likely" means they point that way. "Guess" means nothing does, and only the game can settle it.

Left out on purpose: custom colors, which are parked, and what needs a running world: power, items moving, the to-do list, dismantle refunds and research. So are the player's own things (inventory, equipment, the Codex, emotes), the map with its markers and pings, the resource scanner, chat and other players, ADA's voice and the music. The compass has only its letters, because the vehicles, stamps and buildings on it are the world's.
The photo mode (P) is left out too: it is a whole screen with a camera, filters and frames of its own, and builds nothing. So is mouse button 4, which the wiki lists: the game's own key map has no such button, only G for the dismantle filter.

## Missing, and noticed at once

This is in how building feels, not in what is built, and needs work in Unreal.

| # | What the game does | Here | Evidence | Area |
|---|---|---|---|---|
| 29 | A new part materializes, belts and pipes along their length, and a dismantled one dissolves | The same, with the items that fly in and the sparks. How high an item flies, how it turns, how long it takes and when the last sparks burst are by eye, after videos. A power line has no sparks, and dismantling has none | Sure: files (`BP_MaterialEffect_Build`, `BP_MaterialEffect_Dismantle`, `BuildEffect_*`, `BP_CostEffectActor`, `ThumbRTPCCurve`, `P_PartHitSparks_01`, `P_BuildingComplete_01`, `P_ConveyorMaterialize_01`) | Unreal, materials |
| 31 | The designer stands in a landscape, under a sky with clouds and a sun that moves | A likeness by eye: grass, hills far off that can't be climbed, and Unreal's own clouds. No trees or rocks, and the sun stands still, so that parts keep the light they were compared in | Sure. The landscape isn't in the files that were read | Unreal, core |

## Missing, and noticed often

| # | What the game does | Here | Evidence | Area |
|---|---|---|---|---|
| 5 | Walkways go onto the side of a wall | They only join floors and each other | Sure that they do: wiki, Walkways (patch 0.5.0.0). At what heights is unknown | Core |

## Missing, and noticed sometimes

| # | What the game does | Here | Evidence | Area |
|---|---|---|---|---|
| 10 | The categories of blueprints are in the save game | What is sorted in the game is taken over from the world's newest save, once the game is closed. What is sorted here doesn't get into the game, because saves are never written: a new blueprint starts there without a category | Sure: headers; wiki; saved worlds | Menus |
| 41 | E opens a storage container, and what is in it is saved with the blueprint | No screen. Items in a file that was opened are kept | Sure. How items are saved needs a sample | Menus, saving |
| 15 | A Snow Cannon takes a second click for its angle | One click, level | Sure: headers `mCannonAngle`. Its range is unknown | Core |
| 16 | Vehicle paths can be built, and Auto Connect joins them | The 5 parts are missing | Sure: the game's files; wiki, Patch 1.2.0.0. Needs one sample blueprint | Core, saving |
| 20 | Wall outlets go into a power line, as poles do | Only poles and towers | Sure that they do (patch 0.6.0.6), unknown how | Core |

## Different in detail

| # | What the game does | Here | Evidence | Area |
|---|---|---|---|---|
| 22 | Automated and roll-up gates may not zoop | They do, as walls | Guess: they share the walls' hologram, which zoops | Core |
| 24 | The wheel turns a branch round to the other direction of the track | Pointing picks the side | Guess | Core |
| 42 | E on a radar tower, train station, Dimensional Depot or AWESOME Sink opens its own screen, a power grid has a graph over time, and pipes can be flushed | Not there. All of it is about a running world. Buffers, pumps, poles, power storages, signals and pipes show their numbers with update 16, in a look of its own | Sure: files (`mInteractWidgetSoftClass`) | Menus |
| 27 | A replacement shows only the difference in cost | The new part's whole cost | Guess. The wiki (Conveyor Belts) has the old part refunded and the new one paid in full, but doesn't say which number is on screen | Menus |

## Waiting for a sample from the game

One blueprint, saved in the game, with these would settle them: foundation and roof patterns with one removed, a FICSMAS skin, a vehicle path, a Snow Cannon with an angle, a hypertube through a floor hole, items inside a storage box, and a wall outlet put into a power line.

## Built on a guess

The code works, but only the game can say if it is right. `tools/measure-worlds.mjs` counts in saved worlds how railings, walkways, signs, pumps, signals and tracks really stand. It also counts which lines belong to a placed blueprint, and how long those are that Auto Connect made. Three worlds have settled how sloped railings stand, what they cost, and that the pieces of a cut track keep 12 m. These are left:

- What belts, lifts, pipes and power lines cost. In the cost lists of two blueprints from 1.2.6, two lifts of 8.1 and 4.9 m cost 12 iron plates (16 here), pipes of 11 and 6 m cost 5 copper sheets (9 here), and power lines of 8.8, 2.8 and 18.6 m cost 9 cables (3 here). The formula isn't known, so after an edit the list is saved empty, which the game loads. Everything else costs the same.
- Where along a wire a pole lands, and which way it faces.
- Roofs count as ramps for a sloped railing, corner ramps don't. A row of sloped railings goes on climbing, and gives no warning about clipping into the ramp.
- With Ctrl, the loose end of a belt or pipe goes straight ahead of a free connection, or of the one it starts from. A lift's splitter takes the height of a free connection within 20 m.
- Signs, conveyor ceiling mounts, wreaths and snow dispensers turn in 5° steps with Ctrl. That they turn finer is sure, how much isn't: most signs in the worlds fit 5°, some don't, but those may stand on something else than the nearest foundation.
- A wall is only swapped for one of the same width and height.
- A splitter or power switch that takes another's place keeps its rules, or its name and whether it is on.
- How far a pump on a wall stands from it.
- Only one side of a rail joint branches here, as in all of about 200 switches in the three worlds. The game probably allows both since version 1.1, because its headers name a save version `BackToBackRailroadSwitches`. How such a joint is saved isn't known; one in a blueprint would show it.
- With Controlled X Axis Rotation off, a pipe support stays level after the first click until the player looks up or down by half a step, or 11.25°. The same goes for when Ctrl is let go.
- A belt takes a wall's hole within 1 m of it.
- Which way a signal faces.
- How far away a placed blueprint still connects its hypertubes. For belts, pipes and tracks it is 16 m from end to end, tried in the game.
- A new track that would bend too tightly or climb too steeply is left out, and the blueprint can still be built. One that would only be too short blocks all of it, as in the game.
- An end that Auto Connect can't join to its best place stays open (headers, `FGBlueprintOpenConnectionManager.h`). The game may leave out some impossible places before it chooses, and then it would join more than is shown here.
- Splitters, mergers, junctions and machines of the blueprint in hand don't look for a connection, they only take one. The link check in the panel of the select mode rests on this too, and says so where it matters.
- Auto Connect takes the end that is best in line, not the nearest (wiki, Patch 1.1.0.2). How the game measures that is unknown: here it is how far each end lies aside of where the other points.
- The compass shows 100 degrees of the way around, measured from pictures of an older version. North is right only for a blueprint placed unturned, as the designer here always stands the same way.
- The count of lines at a power pole blinks when the pole is full, and where on the pole it stands.
- That a power grid's highest use counts the clock speed of its machines. That it counts every building, also machines without a recipe, is known (wiki, Power).
- Which fault a railway signal names when it has more than one.
- The elevator's doors and cabin buttons, and how fast doors and gates move, are partly guesses. So are how the game puts its numbers for hypertubes and landing pads together. They are in look-and-feel.md.
- Alt and a number changes the material of the whole hotbar row.
- The dismantle mode for whole blueprints marks at most 50 of them, and leaves alone what wasn't placed as a blueprint. It only knows those placed since the open one was opened, because a file doesn't say which parts came together. What takes the place of one of its parts counts as part of it: an upgrade, or both halves of a line that was cut. The splitter or pole set into that line doesn't.
- Half the length of the box around a blueprint goes up to the next whole metre from 0.325 m on. By saved worlds that limit lies between 0.255 and 0.332. One with four smelters is 1 m wider along one axis in the game, and nothing in its file says why.
- Belts, pipes and tracks that Auto Connect adds count as part of the blueprint that was just placed, so they go when it is dismantled. This comes from counts in two worlds, not from the game's files. The counts are weaker than they looked, because many of these lines are longer than the 16 m that Auto Connect reaches, so something else adds lines to blueprints too. 1,625 lines reach out of the box of the blueprint they belong to and join it to another one. None of them is in all other placements of that blueprint, as saved lines mostly are, so they were added later. 1,585 of them belong to the blueprint with the lower number, 40 to the one with the higher. Unreal counts these numbers down while playing, so that is most likely the newer one, but the count starts again when a world is loaded, so it isn't proof.
- The number of an empty slot leaves a part in hand, and puts a saved blueprint away.

More of these, with how to try each, are at the end of [building-rules.md](building-rules.md) and [look-and-feel.md](look-and-feel.md).

## Closed while making this list

The game has loaded and built all six test blueprints, but most of these haven't been tried there one by one.

- Dismantling has its second mode, for a whole placed blueprint at once (files: `DismantleMode_Blueprint`).
- Belts and pipes hang from the level underside of ramps, and nothing goes under slopes and curves, where the game's files forbid it or don't say.
- Pointing at a placed part puts another of its family in its place.
- Poles and towers go into power lines; middle-click also copies a pole's mark. Power lines can't start on bare ground.
- Saved blueprints can be placed, beside a foundation or against each other, and can connect their belts, pipes and tracks by themselves.
- Tracks can branch, up to three ways, with their switch controls; not beside a station. How a switch is saved is settled by the worlds. Tracks are 12 m or longer, and cost what they do in the game.
- Signals go in the middle of a track, and have a left-hand build mode.
- Wall parts turn, walls tilt, buffers stack, and pumps and valves have the right height, on walls too.
- Belts go through walls that have a hole.
- A saved blueprint is held by the middle of its box on the floor of its designer, not by its lowest part, and Blueprint Snap uses the box that the game keeps around it (from saved worlds, and tried in the game).
- A belt, pipe, hypertube or lift that clips into something is yellow while placing, and so is a part that is put into one of those. The catalog's empty lists had kept this rule from working (wiki, Build clearance).
- Splitters and mergers taken from a lift keep their filters, priorities and paint.
- Part descriptions, facts and fuels are there for the menus.
- The designer can be cleared with one button. Ctrl+Z brings the parts back.
- In Unreal a saved blueprint can be deleted from the list. Its files go to the Recycle Bin, where the game deletes them for good.
- The settings have what a sample copies and Hotbar Scroll Direction.
- In Unreal the first find of a search in the build menu is chosen and described at once (files: `OnDeselectFirstSearchResultIfOtherOptionIsHovered` in `BPW_BuildMenu_Browser`).
- Keys can be changed, also the left Ctrl, the numbers, the wheel and the mouse buttons, and a controller works for walking, the menus, placing and dismantling.
- The buttons of a controller can be changed where the game allows it. It has the ring of hotbar slots, and shakes as strongly and as long as the game's (files: `Widget_RadialMenu`, `FF_BuildGun_*`). Guesses: the right stick points in the ring and the slots go clockwise, and dismantling shakes from the start of the click.
- Saved blueprints have categories and subcategories, and a tab in the build menu. In Unreal, those that were made in the game come here by themselves.
- Each kind of building has its own swatch for new parts, chosen in the customizer.
- The first hotbar starts with the four parts of a new game.
- T hides the help on screen. What the next click does stands above the hotbar, where the game has its key hints (files: `mHUDHints` in `BP_GameUI`).
- A lift's hologram is there before the first click.
- In Unreal: belts carry the player, C slides, B is the flashlight, a jump pad shows where it throws, and Hologram Rotation Mode, One-Click Build and Automatic Clearance Separation are in the settings.
- Not in the game: the panel of the select mode (V) checks whether a second blueprint would link up with the open one, and why an end stays open. It uses the code that places blueprints, so it is as sure as that is.
- Not in the game: the open area, 1200 m of flat land without a designer, where saved blueprints are placed next to each other to see what links up. A build mode of its own there, "End to End (only here)", sets an open end exactly onto another one. In the game, the same place takes nudging, and nothing tells if that is possible against a foundation that leans. Nothing goes under its ground, while the game's land has slopes, and it isn't saved as a blueprint.
- In Unreal too: a blueprint in hand has its four build modes, an arrow at its front, and with Auto Connect a click that fixes its connections before the one that builds.
- In Unreal, with update 14: the pointer hits the game's own shapes, a belt or pipe shows before its first click, held R lists the build modes, and the Power Storage's gauge, the Converter's windows, the programmable splitter's screens, the AWESOME Shop's poster and long beams look like the game's.
- In Unreal, with update 15: building, dismantling, holograms and menus have their sounds; parts materialize and dissolve; the build gun is in hand; automatic doors and gates open for the player; held R lists the two dismantle modes; the elevator has buttons in its cabin and doors at its stops; Christmas lights swing, and a pipe's indicators make room for what is in their way. The controller's buttons, ring, rumble and slow walking came with it too.
- In Unreal, for update 16: the designer's computer opens the blueprint's settings, the compass is at the top of the screen, power poles and towers show how many of their lines are in use, E sets a railway switch to its next track, a middle click takes a placed blueprint in hand while whole ones are dismantled, and E shows the numbers of buffers, pipes, pumps, poles, power storages, switches and signals.
- In Unreal, for update 17: machines stand on legs above uneven ground, the elevator carries the player to the floor whose button is pressed, and the sign of a railway switch shows which track it is set to.
- In Unreal, after update 17: hypertubes carry the player, and E picks the way at a junction or branch. Jump pads throw whoever steps on them, and landing pads catch them. Those, and doors and gates, have the game's sounds. A jump pad's way and the front of a blueprint are shown with the game's own arrows.
- In Unreal, for update 19: a controller types, on a keyboard of our own. The settings have the game's options for a controller's sticks, buttons and lining up, for tilting pipe supports without Ctrl, and for the size and background of the help, the hotbar and the compass, a small cost list and names in the wheels.
- A pump shows the lift it is made for and the most it reaches: 20 and 22 m, or 50 and 55 m (files: `mDesignPressure`, `mMaxPressure`; wiki, Pipeline Pump).
- A power grid goes on through railways between train stations, and to the platforms in a row with one (the station's description; headers: `GetThirdRail`, `RefreshPlatformPowerConnectionsFromStation`).
- A signal of either kind has a fault without a signal that leads out of its block (wiki, Train Signals).
- Side A of a power switch is its first connector, on the left (wiki, Power Switch; files: where the connectors are).
- New machines save their feet as standing on a level floor. A new Oil Refinery had the feet of the sample it was copied from, some of them 3 m off.
- Mirroring a machine that stands unevenly swaps its left and right feet.
- A machine is saved with a slot for every input, whatever its recipe takes, new pipes have no network number, and neither half of a lift cut by a splitter or merger has a head inside it, all as in files saved by 1.2.6.
- Power goes from machine to machine: every building with that mark in the game's files takes two lines (files, headers `mAllowDaisyChaining`; wiki, Power Line). Pumps keep both when they get another mark, and a power tower can't be connected to itself.
- A slot of the hotbar only gets something else, and is never emptied (wiki, Blueprint).
- A switch control can't be picked or dismantled alone; it goes with its tracks (headers: `CanBeSampled`, `CanDismantle`).
- A new belt that Auto Connect draws from a lift has the lift's paint (wiki, Patch 1.1.0.4).
- With Ctrl, foundations on bare floor take the 8 m grid.
- Signs go against the edge of other signs.
- A storage box on a shelf turns right round, foundations and walls share the build mode that was used last, and the arms of a power tower are picked before its foot.
- Mirroring turns signals into left-hand ones and back, and keeps switch controls.
- Four old stairs and walls that only old worlds offer are out of the build menu.

## The same as the game

Checked and found equal: designer sizes, which buildings a designer refuses, names a blueprint may have, all 291 recipes, part names, categories and costs, rotation steps, zoop sizes, the build modes of every part, the longest, steepest and tightest belts, pipes and tracks, line build modes, lines per pole, clock speeds and Somersloops, the main keys, nudging, reach, and the hold to dismantle.
