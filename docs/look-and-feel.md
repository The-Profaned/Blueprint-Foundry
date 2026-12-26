# How building works, and what this app does about it

Game version looked at: 1.2 (the installed game was 1.2.5.3). Wiki pages read 2026-12-25.
Rows marked "files" were read from the installed game (1.2.6) and its C++ headers. Where the wiki says something
else, the files win.
The behaviour, controls and measurements follow the game. The app's own screens (menus, hotbar,
icons, colours, name) are an original design and do not copy the game's artwork, text or layout.
No game model, texture or icon belongs in this repository.

| Topic | In the game | Source | In `src/feel` |
| --- | --- | --- | --- |
| Build menu | Q opens it, right click returns to it from a hologram | [Controls][c] | done |
| Customizer | X opens it; click applies a swatch, holding keeps applying; G keeps to one type. Signs and power lines take no paint, by `mAllowColoring` in the game's data. Right click on a swatch chooses it for new parts of a group: factory, foundation, concrete foundation, coated foundation, concrete wall or pipe. Right click on a material puts it on the parts in the hotbar | [Customizer][p], files (`mSwatchGroup` in the `Desc_*` assets) | done for swatches and finishes seen in opened blueprints; materials done by swapping in the matching part; own colours and patterns wait for an example file. The swatches for new parts are kept in `swatches.json` next to the hotbars. The game's data names no group for seven grip metal stairs and tar roofs: that they go with their concrete ones is a guess |
| Saved blueprints | The build menu has a tab with them. A click takes one in hand, and it is placed as a whole and stays in hand for the next. They sit in categories with subcategories, which an edit mode adds, renames and removes once they are empty, and blueprints are dragged between them. Those in none are apart. The category can also be chosen while saving. They are listed by name, letter by letter, so z10 comes before z2. In the edit mode a cogwheel on each leads to "Remove Blueprint", which asks first. A name can't have an apostrophe, or start with a period | files (`BPW_BlueprintMenu`, `BPW_SmallSettingsButton` and their texts, `Holo_Blueprint`), headers (`FBlueprintCategoryRecord`), [Blueprint](https://satisfactory.wiki.gg/wiki/Blueprint). That turning, locking and nudging work as for single parts is a guess | done in Unreal, inside the open blueprint, with its cost while it is in hand, and the hotbar can keep one. R steps through the game's four build modes. With Auto Connect, a click first fixes the connections, and the next one builds. A cone stands in for the game's arrow at the front, 2 m long, because that one isn't in the files that can be read. Holding R chooses with the wheel, as for parts. The categories are our own, in `categories.json` next to the hotbars, because the game keeps its own in the world's save and not in the blueprint. They have no order of their own: new ones come last. How the game's `Priority` goes together with the names isn't known, so it isn't used, and that capitals make no difference is a guess. The list for opening files has the newest first. A file with an apostrophe or a period in its name still opens and saves |
| Rotation | Mouse wheel turns the hologram; the angle depends on the part | [Build Gun][b] | done, angle comes from `src/rules` |
| Lock and nudge | H locks; only then arrows nudge 1 m, Ctrl 0.5 m, Page Up / Down vertical. The end of a belt, pipe, track or wire moves with its new pole. A turned part goes along its own sides (`GetNudgeSpaceTransform` in the headers). Placing unlocks | files (the arrow keys are mapped only while locked), [Controls][c], tried in the game | done, no distance limit yet |
| Left Ctrl while building | Lines a part up with others: middle with middle, or a connection with one that faces it, up to 2 m aside, and 4 m from 20 m away. It takes foundations and walls, and a machine first when one is near. The loose end of a line does so too, with its pole, and a splitter on a lift takes the height of a connection nearby. Foundations turn in 5° steps instead, and signs and ceiling mounts as well | files (`mGuidelineSnappingDistanceThresholdCurve`, `mGuidelineConnectionAngleThreshold`, `mFineTuneRotationStep`), tried in the game | done in Unreal, in `src/rules/guides.ts`; the web editor still places on half metres with Ctrl |
| Sample | Middle click takes the part under the pointer with its settings. Two options leave out the settings or the paint. In the mode that dismantles whole blueprints it takes the placed blueprint ([Patch 0.8.0.0](https://satisfactory.wiki.gg/wiki/Patch_0.8.0.0)) | [Controls][c], files (`US_SampleCopySettings`, `US_SampleCopyCustomization`) | done: recipe, clock speed and paint come along. Whole blueprints too, with update 16 |
| Build modes | R steps through them, holding R for 0.18 s opens a wheel. Zoop places up to 10 in a line, for foundations, walls, ramps, roofs, pillars, railings, barriers, walkways, stackable poles and shelves, and since 1.2 signs; only foundations have Vertical for a stack. The last mode is kept for foundations, walls and the like together, for pipes and hypertubes together, and for each other part alone. Which parts count with the walls is likely, not sure, because it is set in code. If one part of a line is blocked, none are placed | files (`mBuildModeZoop`, `mBuildModeVerticalZoop` and `mDefaultBlockedZoopDirections` of each `Holo_*` asset; hold time and memory from the headers) | done: holding R lists the modes and the mouse wheel goes both ways; `line.ts` has the directions for each hologram. The web editor doesn't keep the modes of belts, pipes and beams |
| Second click | Conveyor poles, pipe and hypertube supports, ladders and signs on poles: click, look up or down for the height, click. Personnel elevators: click, look up or down for the other stop, wheel to turn it, click. Floodlights and jump pads: click, wheel for the angle, click. Right click takes the part up again | wiki pages of these parts; build steps in the headers | done in Unreal, with its rules in building-rules.md. The web editor builds them in one click, at the lowest height |
| Refusals | A red hologram names its reason in the game's words | files (texts of the build gun) | done in Unreal, in `reasons.ts` |
| Hologram | #00D4FF fits, #FFE100 overlaps softly, #FF7070 is refused, #FF7700 is dismantled; colours are adjustable | files (default hologram colours), [Build Gun][b] | done, and the colours can be changed under Settings |
| Clearance boxes | One box around the hologram and one around each building near it, with four sides and a white outline, red where the two are in each other's way. Foundations, walls, beams and walkways near it get none, and neither do their holograms, nor those of splitters, junctions and most poles | files (`Clearance_Inst`, `ClearanceBox`, `ExcludeForSnapping`), headers (`mCreateClearanceSnapMeshVisualization`), worlds for which parts are lightweight, notes of [0.3](https://satisfactory.wiki.gg/wiki/Patch_0.3) and [1.0.0.5](https://satisfactory.wiki.gg/wiki/Patch_1.0.0.5) | done in Unreal, in `src/rules/outlines.ts` |
| Dismantle | F; hold click for 0.75 s (the wiki says 1 s). Holding Ctrl marks all parts that the pointer comes across, up to 50, and pressing it on a marked part takes marks away. G keeps to one type, also in the customizer when that is opened from here. R changes to the mode for whole blueprints, where a click takes down everything that was placed with the part pointed at | files (`DismantleMode_Default` with its limit of 50, `DismantleMode_Blueprint`), headers, [Dismantle mode][d] | done, timing belongs to the page |
| Reach | 100 m for building and dismantling | [Build Gun][b] | done |
| Quick switch | A tap on E takes the next part in the same group: same place in the menu, material and swap group. Held for 0.2 s it opens a wheel with all groups. With a saved blueprint in hand it is about those in the same subcategory | files (`BPW_Build_QuickSwitch`, `mQuickSwitchGroup` in the `Desc_*` assets), [Blueprint](https://satisfactory.wiki.gg/wiki/Blueprint) and the notes of Patch 0.8.0.0 | done for parts, swatches, finishes, materials and saved blueprints; the web editor has only the tap, and not for blueprints. A tap passes over blueprints that are too large for the open designer, which is a choice of our own |
| Hotbar | Ten rows of ten; Alt + number saves, and a part sits once in a row; with empty hands, Alt + the number of a material puts the parts of that row in it; either Alt + wheel changes row, up for the next one, or down with an option. The first row starts with a Power Pole Mk.1, Power Line, Conveyor Belt Mk.1 and Conveyor Pole. A slot can also keep a saved blueprint | files (`mDefaultRecipeShortcuts` of `BP_PlayerState`, `FGBlueprintShortcut` in the headers, `US_HotbarSwappingScrollDirection`, `MC_ChordActions`), [Controls][c], [Customizer][p] | done |
| Quick search | N opens one field that finds buildings, items and products by the words in their names, at most 10 at once. Choosing a building takes it in hand. The field also works out sums with + - * / ^ %, brackets and `sqrt`. With the build menu open N does nothing: it isn't among the keys that go on working there | files (`BPW_QuickSearch`: its widgets, lists and class defaults; `mInputToPassThrough` of `Widget_BuildMenu`), and the wiki | done in Unreal for parts that can be built, at most 8 at once. Items and products are left out, because there is nothing to do with them here. That % is the remainder of a division is a guess, and so is N in the build menu, as no public source says it |
| Setting up a machine | E on a machine that is looked at, within 20 m, opens its recipe, clock speed, power shards (one for each 50% above 100%) and Somersloops. Recipes are in groups, such as Ingots | files (`Items_Data` texts, `Cat_*` and `Recipe_*` assets). 20 m is the hover pack's reach; the reach on foot isn't in the files. Shards and Somersloops are saved as game version 1.2 does, compared with its own saves | done in Unreal; the web editor sets the recipe only |
| Setting up a sign | E on a sign opens what it shows: one of its layouts, the texts and icons that the layout has room for, the colors of the text, the background and the pattern, glow (off to 3) and a matte or glossy finish. Colors can be brighter than 100%. A new sign starts with the first layout and the texts, icons and colors in the game's own list | files (`SignTypeDesc_*`, `BPW_Sign*`), and the order of a sign's properties compared with signs the game saved | done in Unreal |
| Setting up a smart or programmable splitter | E opens what leaves through the left, center and right output: an item that belts carry, Any, None, Any undefined or Overflow. A smart splitter has one for each output, a programmable one a list, 64 in all. A new one lets everything out at the center | files (`Build_ConveyorAttachmentSplitter*`, `BPW_SmartSplitterRule`, `Desc_*` in `FilteringRules`), and rules compared with splitters the game saved | done in Unreal |
| Setting up mergers, valves, switches and stations | E opens what the part is set to. Priority merger: low, medium or high for each input. Valve: up to 600 m³ a minute. Power switch: on or off, and a name of 20 letters at most. Priority power switch: also a group from 1 to 8, where 8 turns off first and none never does. Truck stations and freight platforms: load or unload. Truck stations: replace other fuel or keep it | files (`Build_*` class defaults, `BPW_PriorityMergerRule`), headers, and settings compared with parts the game saved; [Priority Power Switch](https://satisfactory.wiki.gg/wiki/Priority_Power_Switch), [Priority Merger](https://satisfactory.wiki.gg/wiki/Priority_Merger) | done in Unreal |
| Setting up lights | E on a street light, floodlight tower or light panel: on or off, one of seven colors, 10 to 100% intensity, and night mode, in which it's dark during the day. A panel sets all lights wired to its light connector, through poles, towers and wall outlets, as far as the next panel or power switch. Ceiling lights and wall floodlights have no screen, so only a panel or pasted settings change them. The colors belong to the world, and the blueprint has only their number | files (`Build_*` class defaults, `BPW_LightsControlPanel`), headers; [Lights](https://satisfactory.wiki.gg/wiki/Lights) | done in Unreal |
| Settings for playing | Mouse sensitivity from 1 to 10 (usually 4), inverted look, field of view from 20 to 120° (usually 90), sprinting and crouching while the key is held or on and off with it (with a sprint that ends when the player stops, if wanted), clearance boxes, and the four hologram colours. For building: One-Click Build, Automatic Clearance Separation, Hologram Rotation Mode with the side that faces the player, whether the middle click takes settings and colours along, which way Alt with the wheel goes through the hotbar rows, whether a pipe support tilts with Ctrl or without (Controlled X Axis Rotation), and the volume. The middle click's two are on from the start, the others off | files (`US_*` in `Settings/OptionsMenu`) | done in Unreal. The program keeps them next to its graphics settings, not in the blueprint |
| Choosing keys | The options list what each key does. A key can be changed there, alone or together with Ctrl, Shift or Alt on either side, and a key that something else has is pointed out. Flying (Ctrl+F), copying and pasting settings (Ctrl+C, Ctrl+V) and the hotbar rows (Alt + wheel) are such pairs from the start | files (`MC_*` in `Inputs`, such as `MC_ChordActions`, and the texts of the options), headers (`FFGCustomInputActionMapping`, `UFGInputTriggerChordBinding`) | done in Unreal, under Settings, Keys. The usual keys are the game's; V, M, Home, Delete and Tab for whole designs, O and T are listed with them, and so are Ctrl with A, D, S, Z and Y. Our own choices: a key that something else has changes places with it, Ctrl, Shift or Alt alone is chosen when it is let go, of two actions on one key the one that needs more keys held wins, Shift with the key for undoing does it again, and Esc, Enter, the right Ctrl, the right Alt and Alt with F4 can't be chosen. Alt with the key of a slot fills it, so a slot can't be on Alt itself. A held action ends when its main key is let go, not when Ctrl is. In menus the mouse stays as it is. A click that comes back from another window only gives the mouse to the view again |
| Settings for the screen | HUD Scaling and Tooltip Scaling: 0.2 to 10, usually 4.5, for 0.2 to 2 times. Compass and Hotbar Background Opacity: 0 to 10, usually 0. High Contrast Build/Dismantle Mode puts more contrast behind the words of those modes, Small Build/Dismantle Mode Cost Size makes the items of the cost smaller, and Text in Radial Menus shows names under the icons: all three off at first | files (`US_*` and their texts) | done in Unreal, under Settings, Screen. 4.5 is exactly the size that the help has here. Guesses: that menus and the screens of machines keep their size, that the high contrast is black, how small the small cost is, and that the background only makes ours darker, which the hotbar has at 0 too. "Show only missing cost" is left out, because the designer has no inventory to compare with |
| Settings for a controller | Look sensitivity sideways and up and down: 0.1 to 10, usually 5, for 0.1 to 4 times. Movement sensitivity sideways and ahead: 0.1 to 10, usually 10, for 0.1 to 1. A dead zone for looking and one for moving: 0 to 10, usually 2, for 0.01 to 0.99 of the stick's way. Looking and moving can each be inverted both ways. Hold To Snap Building: off, the button turns lining up on and off, and Remember Snapping Toggle keeps it on. South Paw swaps what the sticks do, Select - Cancel Swap the buttons for choosing and going back, Auto Release Sprint ends a sprint that was turned on once the player stops, and Controller Type changes which buttons are shown: all off or Default at first. KBM Switch on Controller Disconnection is on | files (`US_Gamepad*`, `US_Invert*`, `US_HoldToSnap`, `US_RememberSnapping`), which differ from the wiki's Settings page: that has 0.1 to 2 for looking and 0.6 for its dead zone. That Hold To Snap Building is on at first on a PC is from the wiki | done in Unreal. A guess: lining up that isn't remembered ends when one stops building or opens the build menu, and what is remembered lasts until the program closes. In menus a dead zone counts for 0.4 at most, so that a controller can always change it back. More guesses: South Paw changes only walking and looking, so the left stick still moves the cursor and the right one still points in wheels, and Select - Cancel Swap counts only in menus. Controller Type has only the names of an Xbox controller and of a DualSense, because the program sees every controller as an Xbox one |
| Controller | Every action also has a button, some with a long press or a second button | files (`MC_*` in `Inputs`, `Widget_RadialMenu`) | done in Unreal with the game's buttons for walking, looking, the build menu, placing, locking, nudging, modes, similar parts, dismantling and sampling. The left shoulder held for 0.3 s brings the ring of hotbar slots: the right stick points at one, letting go of the shoulder takes it, and the cross goes to another row. In the build menu Y opens the ring for the part under the cursor, and A puts it in a slot. In menus the left stick moves the cursor, A clicks, X is the right click, B goes back and the right stick scrolls, which is our own choice. The help names the buttons while the controller is used, and the keys again after a key or click, or once the controller is gone. The buttons can be changed under Settings, Buttons, except for those that the game keeps too: the sticks, the menu button, nudging and those in menus. A button that something else has keeps doing one of the two, and is pointed out. Copying and pasting settings stay with the right trigger, whatever else is on it. The game has no buttons for undoing, saving or selecting in a blueprint, so these are our own choice: a tap on Y undoes, and holding Y for 0.5 s does it again. Holding the View button for 0.5 s saves, and a tap hides the help. The cross down starts and ends selecting. While selecting, the cross up takes every part, right only one kind and left makes a copy, X moves, a tap on the right stick goes to the panel and holding it for 0.5 s removes the parts. In the game Y is the inventory, View the map and the right stick the ping, which the designer doesn't have |
| Typing with a controller | A text field brings up Steam's keyboard | headers (`SteamDeckPlatformTextField.h`, `UFGVirtualKeyboardLibrary`), files (`VirtualKeyboardDismissAction`) | done in Unreal with a keyboard of our own, because Steam's only works in a program that was started from Steam. It comes when A clicks a text field, over or under it. The cross or the left stick goes from key to key and A types. X deletes, Y is a space, LT capitals, RT signs, LB and RB move in the text, Menu is done and B closes it |
| Vibration | The controller shakes for building, turning, sampling, dismantling, painting and sliding: a short buzz of the small motors, and for dismantling a thump of the large ones after 0.6 s. It can be turned off, or made weaker in ten steps | files (`FF_BuildGun_*`, `FF_Player_Slide`, `US_GamepadRumble*`) | done in Unreal. That dismantling shakes from the start of the click is a guess: the thump then falls on the moment that the part goes |
| Standby | The same screen has a switch that puts a machine, generator, drone port or AWESOME Sink on standby. Copying settings leaves it out | files (`Widget_StandbyButton` in the screens of those parts), headers (`mIsProductionPaused`; the copied settings have no field for it), and machines that the game saved on standby in versions 33 to 42 | done in Unreal |
| Doors | E on a door in a wall switches it to its next mode at once, without a screen: automatic, always closed or always open. The words at the crosshair say which is next. Garage doors and automated gates only open by themselves. A door that is always closed stops the player | files (texts `Doors/Modes`, `mCanBeLocked` of `BUILD_SingleDoor_Base_01`), headers (`EDoorConfiguration`), [Center Door Wall](https://satisfactory.wiki.gg/wiki/Center_Door_Wall). That E goes through them in the order of the header is a guess | done in Unreal; whether a player can walk through an open one wasn't checked. Automatic doors, gates and garage doors open for the player, see [below](#what-moves) |
| Railway switches | E on the control beside a railway switch leads trains to its next track at once, without a screen, from left to right and round again. The words at the crosshair say which track is next | files (text `Trains/RailroadSwitch/LookAtDescription/Toggle`; the control has no `mInteractWidgetSoftClass`). That it goes from left to right is a guess | done in Unreal, with an arrow on its sign, see [below](#what-moves) |
| Lines at a pole | With a power line in hand, a pole, wall outlet or power tower that is pointed at shows how many lines are at its connector and how many it takes, such as 2/4, with a dot for each. When no more fit, it blinks | files (`Widget_PoleConnections`: its text, dots, 0.15 s to move in, and the 1.5 s of `FullAnim`; `mConnectionWidgetClass` of the poles and the tower), headers (`StartIsLookedAtForConnection`). Where on the pole it is and that `FullAnim` is for a full one are guesses | done in Unreal, in a look of its own |
| Numbers of a part | E on a pipe, fluid buffer, pump, valve, pole, wall outlet, power tower, power storage, power switch, Alien Power Augmenter, throughput monitor or railway signal shows its numbers. Nothing runs in a blueprint, so amounts and flows are zero, beside what the part holds or lets through. A power grid shows what everything on it would use and make. A signal shows what it does without a train, or why it can't work | files (`mInteractWidgetSoftClass` and the texts and layouts of those screens; `mRadius` of pipes, `mDesignPressure`, `mMaxPressure`, `mStorageCapacity`, `mPowerStoreCapacity`, `mBaseBoostPercentage`), headers (`ERailroadBlockValidation`, `FGBuildableCircuitBridge`), [Power](https://satisfactory.wiki.gg/wiki/Power), [Train Signals](https://satisfactory.wiki.gg/wiki/Train_Signals), [Pipeline](https://satisfactory.wiki.gg/wiki/Pipeline), [Power Switch](https://satisfactory.wiki.gg/wiki/Power_Switch), [Railway](https://satisfactory.wiki.gg/wiki/Railway). That the clock speed of machines counts for the grid is a guess | done in Unreal, in a look of its own. Not there: the graph over time and flushing |
| Solid parts | Parts stop the player with the boxes and hulls that the game's own models have for that, so doorways, frames and the space under belts are open, and one can stand on foundations, stairs, belts and machines. Along belts, pipes, hypertubes and rails there are boxes instead. Power lines, vehicle paths, and models without boxes or hulls let the player through. The floor and posts of the Blueprint Designer are solid too | files (`BodySetup` of the meshes, the collision profiles of each part's pieces and in `DefaultEngine.ini`, such as `WireMesh` for power lines), headers (`COLLISION_EXTENT` and `COLLISION_SPACING` of `FGBuildableConveyorBelt`, `FGBuildablePipeBase` and `FGBuildableRailroadTrack`). | done in Unreal. Whatever closes around the player, such as a part placed where they stand, lets them out first, which is a guess. Lamps that were turned stop the player where they are when new. |
| Portals | E opens the name of a portal. Linking two of them belongs to the world, and so isn't here | files (`BPW_Portal`), headers (`mPortalName`) | done in Unreal |
| Setting up an elevator | E on a personnel elevator or one of its stops opens its floors, the lowest one first: the name, icon and icon color of each, and one of nine songs, shuffle or no music. A floor is named after its height until it gets a name of its own | files (`BPW_ElevatorStop`, `BPW_ElevatorFloorStop_Editor`, `ESL_ElevatorSongList`), headers, and floors compared with elevators the game saved; [Personnel Elevator](https://satisfactory.wiki.gg/wiki/Personnel_Elevator). The order of the floors is only from the wiki's [picture](https://satisfactory.wiki.gg/wiki/File:Elevator_open_gui.jpg) of May 2026, the files don't say it | done in Unreal, with the icons on the buttons inside the cabin |
| Copying settings | Ctrl+C on a part and Ctrl+V on another of the same kind, or two buttons on the screens of machines, generators and miners: recipe, clock speed and Somersloops of machines, generators and miners, and what signs, splitters, priority mergers, lights and light panels are set to. Each kind of part has its own memory. Valves, power switches and stations have none. What the game does when a machine without a recipe is copied isn't known: here the other machine keeps its recipe and gets the clock speed and Somersloops. Middle click copies settings too, which the game's options `Sample Copy Settings` and `Sample Copy Customization` have on from the start | files (`US_SampleCopySettings`, `BPW_CopyPasteButtons`, functions of the `Build_*` classes), headers (`mFactoryClipboard`); [Controls][c] | done in Unreal |
| Flying | Flight mode: 1400 cm/s, 2777 sprinting; up and down 1400, 2400 sprinting; Space up, C down. The [hover pack][h] is slower: measured at 650 and 1300. Parts stop a flying player | files (player's movement). Flying through parts is a cheat of its own in the headers (`PlayerNoClipModeOnFly`), so it is a guess that parts stop the player without it | done as flight mode |
| Climbing ladders | Look at a ladder and walk at it, both within 20°, to take hold. Forward goes up and back goes down, at 500 cm/s. Space hops off backwards, and so does looking more than 70° away. The ladder can be climbed on both sides. 38 other parts have climbing zones of their own, most of them machines | files (the zones: `BP_LadderComponent` in each part, `mWidth` of the ladder), headers and their published defaults (`FGLadderComponent`, `mClimbSpeed`, `mJumpOffLadderVelocity`) | done in Unreal. Guesses: how deep the zones of the ladder itself are (the game makes them in code), that the player is drawn in to the rungs and how fast, and that their speed takes them up past the top |
| Compass | A line at the top of the screen, 800 wide, with N, E, S and W over it and a dot under each letter. North is -Y and east +X. The letters fade out at the ends. Vehicles, stamps and buildings such as the HUB are on it too | files (`FGMapCompassSettings` in the game's settings, layout of `Widget_Compass_new`), headers (`FCompassEntry`), wiki (HUD) for its pictures | done in Unreal, for a designer that stands unturned, with the four letters only. That it shows 100 degrees of the way around is measured from two pictures on the wiki, from before version 1.0 |
| The designer's computer | A computer with a desk and the Blueprint Storage Box stands at one edge of the designer. E on it opens the screen for the name, description, directory, icon, color and cost, and for saving, loading, removing and clearing | files (`mTerminalMesh`, `mStorageLocation`, `mIsUseable` and `mInteractWidgetSoftClass` of `Build_BlueprintDesigner*`, and the texts of its screen) | done in Unreal: it opens "Blueprint settings", which leads to the list with all blueprints, where others are opened and deleted. O and Ctrl+S still work from anywhere. The storage box doesn't open, because parts cost nothing here |
| Clearing the designer | The Blueprint Designer has a button that takes all buildings out of it. One without buildings can't be saved | files (texts of the designer's screen) | done in Unreal: "Remove all parts" under "Settings and save". Ctrl+Z brings them back, so it doesn't ask. Unsaved ones are also kept as a backup, and come back after a crash |
| Sliding | C while sprinting ahead slides, at up to 1.16 times the speed of a sprint, for about 1.7 s on level ground. Uphill steeper than 7° there is no sliding, and downhill it goes on for longer. A jump out of it, or up to 0.15 s later, is 1.5 times as fast upwards and 1.3 times ahead | files (`SlideCurve`, `SlopeCurveMultiplier`, `mMaxSlideAngle`), headers and their published defaults (`mBoostJump…`) | done in Unreal. Guesses: that the slope changes how fast the slide's time passes, that a slide ends at the speed of crouching, and that keys don't steer it |
| Riding belts | A belt moves whoever stands on it, as fast as its items: from 120 cm/s for Mk.1 to 2400 for Mk.6. Who jumps or falls off keeps that speed | files (`mSpeed`), headers (`mAddedVelocity`, and the belt's velocity for what stands on it) | done in Unreal. That the speed is kept is a guess |
| Jump pad's way | A jump pad in hand shows where it throws the player, and so do placed ones within 100 m. A landing pad in hand shows those too | files (`Holo_JumpPadLauncher`: 2500 cm/s, an arrow every 450 cm, one 430 cm over the landing), headers and their published defaults (`DisplayNearbyJumpPadTrajectories`) | done in Unreal, with the game's arrow. The game bends it along the way, and here it is straight |
| Jump and landing pads | A jump pad throws whoever steps on its plate along that way, and in a landing pad the fall ends softly, in green light. Who flies is left alone, which is a guess | files (`mLaunchVelocity`, `mLauncherBox`, `mDampeningFactor`, the hull and light of the landing pad), headers (`CalculateLaunchVelocity`) | done in Unreal, without power |
| Riding hypertubes | Walk into an entrance, and leave at the first end that joins nothing. W speeds up, S slows down and turns round. At a junction or branch up to 130 m ahead, E takes another way | [wiki](https://satisfactory.wiki.gg/wiki/Hypertube), files (`mPipeData` of the player, `mInitialMinSpeedFactor`, the ways through junctions) | done in Unreal, without power. Tubes that meet in a floor hole aren't joined in any file seen so far |
| Flashlight | B turns it on and off, 80 m far and 60° wide | files (`FlashLight1P` of the player, `IA_ToggleFlashlight`) | done in Unreal, without the pattern in its beam. By day it only shows from near |
| Deleting a blueprint | The Blueprint Designer has a button that removes a saved blueprint. It asks first, deletes the file from the computer, and that can't be undone | files (texts of the designer's screen) | done in Unreal, in the list of blueprints. The cogwheel in the build menu does the same. It asks first too, but both files go to the Recycle Bin. One that is open stays open, as unsaved work |
| Designer room | 32, 40 or 48 m cubes; parts must be fully inside | [Blueprint Designer][r] | limits are in `src/rules` |

## Models and icons from your own computer

**Models folder** in the editor shows parts with models and icons from a folder you choose. The files
are read in the page only. They are never uploaded, and must not be added to this repository.
Parts without a file stay plain shapes. The folder needs a `parts.json`:

```json
{
  "/Game/FactoryGame/.../Build_SmelterMk1.Build_SmelterMk1_C": {
    "model": "models/smelter.glb",
    "icon": "icons/smelter.png"
  }
}
```

Models are glTF binary (`.glb`), in metres with Y up, placed relative to the part's origin.
glTF (x, y, z) is the game's (x, z, y) divided by 100.

Parts that vary in size can list more files, next to or instead of `model`:

```json
"sizes": [{ "height": 100, "model": "models/pole.0.glb" }, { "height": 300, "model": "models/pole.1.glb" }],
"pieces": { "mBottomMesh": "models/lift.bottom.glb", "mMidMesh": "models/lift.mid.glb" }
```

`sizes` holds the whole part at each height, for poles and supports. `pieces` are named after the game's own
properties, and `numbers` holds the game's own lengths and angles for them. `src/editor/pieces.ts` works out
which models make up a part and where each goes, for the web editor and for Unreal.

A signal's piece `mLeftHandedMesh` is the whole signal as it stands on the left of the track, placed relative to the
part's origin like its `model`. Without it, the right one is drawn as its mirror image. Railings on ramps are parts of
their own (`Build_FenceRamp_8x1_L_C` to `_8x4_R_C`, `Build_SM_RailingRamp_8x1_01_C` to `_8x4_01_C`), each with its own entry.

The Unreal version also shows what the game's build gun shows at connections and along a jump pad's way, if `models` has these files. They need
no entry in `parts.json`: `Mark_Arrows.glb` (`Equipment/BuildGun/Mesh/Arrows`), `Mark_Frame.glb` (`.../Input`),
`Mark_PipeFrame.glb` (`.../PipeFrame_Temp`), `Mark_Power.glb` (`PowerLine/Mesh/PowerLineHologramMesh`),
`Mark_Lift.glb` (`-Shared/HologramMeshes/SM_FlowHologram_01`), `Mark_Throw.glb` (`JumpPad/Mesh/SM_TrajectoryArrow_01`),
`Mark_Front.glb` (`.../Arrow`), for the front of a blueprint, and `Mark_Way.glb` (`PipeHyperJunction/Mesh/SM_HyperTubeJunction_Indicator_2`),
for the way that is taken through a hypertube junction.

### The full-quality folder for Unreal

The Unreal version can also read the meshes and textures as the game stores them, from `LooksFolder`. It is
another export of the same game files, with another `parts.json`. `tools/unreal-export` makes it from the installed game, with `parts`, `signs`,
`hits`, `items` and `gun`, each with a folder to write to. The paths at its top are fixed, so change them to yours:

| Key | What it holds |
| --- | --- |
| `parts` | By class path: `draws`, a list of `{mesh, at, materials?, dims?, turns?}`, the same for each of `pieces` and `sizes`, and the `swatch` a new one gets: its own, or else the one `BP_GameState` has for its swatch group |
| `meshes` | By asset path: `file`, the materials in its `slots`, and `field`, the mesh's distance field |
| `materials` | By asset path: `chain` from the instance to its master, blend mode, and its `numbers`, `colors`, `switches` and `textures` |
| `textures` | By asset path: `file`, pixel `format`, `srgb`, and how it goes on past its edges |
| `swatches`, `slots` | Which color slot a swatch points to, the colors of a new game, and the metalness and roughness of each finish |

`GameModels.cpp` reads the files: `.mesh` has every level of detail with the screen size it is for, and
`.tex` the compressed picture with every smaller copy. A `.field` tells how far each point around the mesh is from it.
The sky's light is dimmed with those under and between parts, except near a piece with `dims` false. A piece with
`turns` is a lamp, the top of a jump pad or the lever of a power switch, which the player sets.

What stops the player is in a `hits.json` next to it, and `PartSolids.cpp` reads it. Without it, they pass through every part:

| Key | What it holds |
| --- | --- |
| `meshes` | By asset path: `boxes`, each its middle, turn and half its size, and `hulls`, each a list of corners |
| `parts` | By class path, with `:` and the name for each of `pieces` and `sizes`: a list of `{mesh, at, door?}`. A `door` only stops the player while it is always closed |
| `ladders` | By the same names as `parts`: the zones where the player can climb, each its middle, turn and half its size. X goes to the wall |
| `lines` | For belts, pipes and rails: `half` the size of a box, `every` how many cm there is one, and how far `up` |

The legs of machines are in a `legs.json` next to it, and `GameModels.cpp` reads it. Without it, there are none. It has more
`meshes`, `materials` and `textures` like `parts.json`, and by class path in `parts`:

| Key | What it holds |
| --- | --- |
| `mLegMesh`, `mFootMesh` | Lists of `{mesh, at}`: those of `FGFactoryLegsComponent`, or the usual ones of `BP_FactorySettings` |
| `longest` | How long a leg can get, in cm |
| `shortest`? | `mMinimumLegLength`: 0 or less shows legs on a flat floor too, as for the Nuclear Power Plant |
| `feet` | By number, the socket of the machine's model that a leg hangs from: x, y, z, the way it is turned in degrees, and how wide the leg is |

Three things about legs aren't in the game's files, so they are guesses: that a leg is stretched between its socket and the ground,
that machines without a `shortest` show legs from 1 cm, and how high above a machine the game starts to look for the ground.
[Since Update 4](https://satisfactory.wiki.gg/wiki/Buildings#Legs_and_feet) most machines show legs only above a slope or a gap.

What parts cost is in an `items.json` next to it, in the form of `parts.json` with an `icon` for each: the models that the game shows on belts.
`ThrownItems.cpp` lets them fly to what is being built. Without it parts are built without them, and rise at once.

Signs need a `signs.json` next to it, and the Open Sans files in `fonts`. It has the `types` of signs with what a
new one shows, the `layouts` as trees of widgets, the `icons` by number, and more `textures`. `SignPictures.cpp`
draws them. Matched by eye, not taken from the game: how bright each of the four glow steps is, how much a
glossy sign shines, and the shapes of the two gradients, the round one and the wave.

The build gun and the arm that holds it are in a folder `gun` in it, and `BuildGunView.cpp` reads them. Without it nobody holds anything.
Its `parts.json` has the same `meshes`, `materials` and `textures`, empty `parts`, and a `rig` with its `file`, the `materials` of its
sections and the names of its `moves`. The file is little endian: `SFR1`, then how many bones, sections and moves. A section has the
number of its material, how many vertices and corners, then all positions, normals, tangents with their sign, and UVs, for each vertex four
bones (int32) and their four weights, and the corners. A move has its number of pictures and how many there are a second, then for each picture
and bone the x, y and z axis and the origin that take the mesh from where it was modelled to where the camera sees it, x ahead and z up.
The last bone is where the light starts. The poses come from `SK_Pioneer_1P_01` and `SK_BuildGun_01` with the `BuildGun...` animations in
`Player/Animation/FirstPerson` and `Equipment/BuildGun/Animation`, 64 cm above the middle of the player's capsule.

| What | Where it is from |
| --- | --- |
| When it moves | The script steps in the blueprints of the build gun's states: `BuildgunEquip_01` when it comes out, `BuildGunPrimary_01` with every click to build, at twice the speed to paint, and `BuildGunDismantle_01` while a dismantle click is held |
| The scan | `BuildgunScan_03` is in the file, but no blueprint in the game's files starts it, so the app doesn't either |
| The light in front | `NS_HoloBuildBeam` is a sheet of light of 25 cm at the gun, and doesn't reach to the hologram. Its size is from its bounds, its color is that of the gun's lamps, and how it fades is by eye |
| Not as in the game | The whole gun follows the eyes up and down, where the game tilts the arms. The body isn't drawn, so the sleeve goes on straight behind the elbow |

### Sounds for Unreal

`sounds` in that folder has the game's own sounds, exported from its Wwise banks by `tools/sounds`. Without it the app is silent and works the
same. Like the models, they belong to the game's developer, so they stay out of this repository and the packaged app.

`sounds.json` has `events`, by the game's names, such as `Play_UI_Hologram_Snap`. Each lists what it starts (`id`, `delay` and
`fade` in ms, `db`, `cents`, `start`) or stops (`stop`, an `id`). `start` is a node: `play` with the number of a `.wav` (16 bits,
one or two channels; the few that surround the player are turned into left and right) and perhaps `loop`, or a list of nodes: `all` at once, or one each time from `random` or `sequence`. With
`continues` such a list plays on by itself, `times` times (0 is for ever) with `gap` ms between. A `switch` picks from `cases` by
`surface` or `speed`, or takes `otherwise`. One with
`limits` goes by the number `Play` is given: the case of the last limit that isn't above it. Any node may have `db`, `cents`, `lowPass` and `highPass` (0 to 100, as in Wwise), which add up on
the way down, and `dbRange` and `centsRange` for chance. `built` has the event of parts that don't sound like the others when
they are built, and `surfaces` what the player walks on, by the class of the part.

`UBuildSounds` decides what is heard when. The sounds of the build gun are where the game's own blueprints of it have them.

| When | Event |
| --- | --- |
| a part is built | `Play_F_Construction_ConveyorHub`, or the one in `built` |
| parts are dismantled | `Play_UI_Dismantle_M`, after `Play_Dismantle_Bleeps_Stereo` while the button is held |
| a hologram snaps, turns, or gets its first end | `Play_UI_Hologram_Snap`, `Play_UI_BuildGun_RotateHolo`, `Play_UI_Hologram_HalfPlaced` |
| a row gets longer or shorter | `Play_UI_Hologram_Snap_Zoop` |
| something is painted, or can be | `Play_UI_BuildGun_Zoop`, `Play_UI_BuildGun_Customizer_Snap` |
| an elevator is told where to go, moves, or its doors slide, within 20 m, which is a guess | `Sfx_PElevator_Interact_SelectFloor`, `Sfx_PElevator_MovingUp_Start` and `_Stop` in both directions, `Sfx_PElevator_DoorOpen` and `DoorClose` |
| a door, gate or garage door starts to move, within 20 m | `Play_B_Doors_Opening` and `Closing`, `Play_B_Doors_Big_…` and `Play_B_Doors_GarageDoor_…`. Which of them sound together is a guess |
| a jump pad throws the player, who falls into a landing pad, and leaves it | `Play_F_Launch_JumpPad`, with a number that is a guess, `Play_B_FactoryTraversal_Jelly_Inside` until its `Stop_…`, `…_ExitBlob` |
| the player gets into a hypertube, chooses a way, goes through a junction, and gets out | `Play_EnterTube` and `Play_AmbienceTube_Client` until `Stop_AllSoundsInsideTube`, `Sfx_HyperTube_Junction_Select`, `…_Whoosh`, `Play_ExitTube` |
| a foot comes down | `Play_FootStep_SwitchEvent`, in the rhythm of the game's walking animations |
| a part, blueprint, swatch or material in a menu is pointed at, or clicked | `Play_UI_BuildMenu_Hover_Category`, `Play_UI_BuildMenu_Hover_Select_Finish` |
| so are the tabs and categories of the build menu | `Play_UI_BuildMenu_Hover_Radial`, `Play_UI_BuildMenu_Hover_Select` |
| so is any other button | `Play_UI_MainMenu_MouseOver`, `Play_UI_MainMenu_Click` |
| the wheel of similar parts, or the ring of the hotbar, points at another one | `Play_UI_BuildMenu_Hover_Radial`; for the ring that is a guess |

The settings have one volume for all of them. The game's options have more, for single kinds of sounds.

Not the same as in the game: what the filters of 0 to 100 are in Hz is a guess, the sounds are as loud from any distance, and
the noises while a part assembles itself are still missing.

To check them without hearing them, start the app with `-DeterministicAudio -SoundsTo=<folder>/heard.wav`, which writes what would be
heard, and `-LogCmds="LogDesignerSounds Verbose"`, which logs each event.

### How the game puts parts together

A machine's status light blinks red [without power](https://satisfactory.wiki.gg/wiki/Indicator_Light), which is how the app
draws it. Its color is from `BP_ProductionIndicatorInstanced`. How fast it blinks and how bright it is are by eye.

The sheet of the Mk.6 belt is see-through and [glows in its paint](https://satisfactory.wiki.gg/wiki/Conveyor_Belts). Its waves are
measured from the icon, and whether they move isn't known. The Mk.6 lift's light has the same color, as its material says.
Both pulse with the strengths and speeds in their materials, along a curve chosen by eye.

Some pieces are only added by a part's program, once a player is near. The exporter has the two parts where they show in a
blueprint: the mixer and the liquid of the Blender, and the rays of the conveyor monitor. The monitor's screen is the
game's own layout and stands at 0, as nothing has passed yet. The thirteen rays are measured from its icon. A power switch shows its
`mBuildingTag` on both sides, and an elevator's floors their names over the doors, with the places from the game's files.
How large those letters are is by eye.

A power switch keeps `mIsSwitchOn` only while it is on, and its blueprint turns the lever to 65° for on and -90° for off.
The landing pad's green jelly is only there while the pad works, so a pad without power has none.

A priority merger has [one, two or three lights](https://satisfactory.wiki.gg/wiki/Priority_Merger) above and beside each input, for low, medium and high.
Which third of a light belongs to which priority, its color and the gaps are measured from the icon, where the inputs have 0, 1 and 1 as in the material.
It has no power connection, so the lights are always on.

The light of a door in a wall is [red while it is always closed, and green otherwise](https://satisfactory.wiki.gg/wiki/Walls). The icons show the red one.
Always open, its halves and its top stand 100 cm out of the way. The model's vertex colors have their directions, and the material a `Percentage`
that goes to 100. That one percent is one centimetre is a guess, which just clears the frame.

Lights, their colors and machines on standby look the same in the designer whatever they are set to, because nothing has power there.
That a machine on standby blinks red rather than yellow without power is a guess. An elevator floor's icon and color aren't on the button outside,
whose material has no picture. They are on the buttons inside the cabin. The board for those is 70 cm wide and high, `mButtonRadius` is 7 cm and an elevator
has 25 floors at most (`BP_ElevatorCabin`, `FGBuildableElevator.h`), which is five rows of five. The lowest floor is at the bottom left and the button of the floor
where the cabin stands is green, as in a [picture on the wiki](https://satisfactory.wiki.gg/wiki/File:Elevator_open_gui.jpg), with the colors in `FGElevatorTypes.h`.
That the icon fills its button is a guess.

The jump pad's angle is that of the launch: 0 is forward and 90 straight up, with the pad flat. That is from the
[range graph](https://satisfactory.wiki.gg/wiki/File:Jump_Pad_range.png) on the wiki, and the pad turns the way its icon shows.
That a floodlight faces down at 0 and forward at 90 is worked out from its model and icon.

From the C++ headers, the class defaults and the program of the installed 1.2.6. Nothing was compared with
the running game yet.

| Part | How |
| --- | --- |
| Belts, pipes, hypertubes, rails | The line is cut into equal lengths, as near as fits to 2 m, 2 m, 1 m and 12 m, and the model is bent along each. A pipe's model is only 1 m long and is stretched |
| Wires | One model from end to end that hangs 48 cm in the middle, however long the wire is. The app bends it as a parabola, which is at most 1.5 cm off |
| Lifts | `BuildStaticMeshes` in `FGBuildableConveyorLift.h`: middles every 2 m, half a one where a lift goes into a floor hole. Going down swaps the ends, and turns the Mk.6's middles over |
| Bellows of lifts | From 1 m to 2 m in front of an open end or a belt, to 3 m at a machine, splitter or merger, and to 4 m at another lift |
| Pipe indicators | At the straight stretch nearest to the middle of a pipe of 5.5 m or more, tried every metre. The game also skips places where something is in the way. So does the Unreal app, with the size of the pipe itself as a guess, and without a free place it draws none. The web editor doesn't check |
| Pipe and hypertube supports | The holder tilts by `mVerticalAngle` about the middle of the pipe. The folder has it apart from the poles, as `mSupportMeshInstanceData` and `mPole0` to `mPole3` |
| Beams | One stretched model. Only shelf beams repeat theirs, every metre |
| Ladders | At most 10 pieces of 2 m |
| Elevators | The shaft leaves out the 4 m above each stop, which has its own. The web editor draws it through them |

Not done yet: the web editor always shows floodlights, jump pads and power switches in one position, and its Christmas lights don't swing sideways. The web editor draws
every lift as if its ends were open. Holograms of pipes already show the indicator, which the game adds once they are built.

### What moves

| Part | How |
| --- | --- |
| Where a door opens | While the player touches a box around it: `Deco_DoorCenter`, `Deco_DoorSide` and `Deco_Door_Big`, 32 cm by their scale, which gives round numbers. 10 m deep, 4.7 m wide and 2.7 m high for a door, 15.8 m, 13.4 m and 3.8 m for a gate or a garage door |
| How fast | `mMovementRate` is 200 for a door, with `EasingFunction` `ExpoInOut`, and 125 for gates and garage doors, without one. That it is percent per second, so 0.5 s and 0.8 s, is a guess. It fits the length of their sounds, 0.7 s and 1.4 to 1.7 s |
| How a gate opens | `DoorLengt` 565 and four panels, which the green of the vertex colors counts. That each goes a third less far than the one before, until they stand behind the last one, is a guess that fits the model |
| How a garage door opens | That its slats go straight up and gather at the top is a guess. The game's material also hides them there |
| Elevator doors | At the stop where the cabin is: 1 s to open, 1 s to close and 3 s of waiting in between, from the headers' defaults (`mDurationToOpenDoors`, `mDurationToWaitAtStop`), as smoothly as the stop's own timeline (`CurveVector`, 0 to 1 in 1 s). That each half slides 1 m to its side was measured in the wiki's [picture of open ones](https://satisfactory.wiki.gg/wiki/File:Personnel_Elevator_Exterior.png). Here they also open for who comes near, and close 3 s after they left. That the game's do and where that is, are guesses: the box that the game's part has around its door |
| Riding an elevator | E on a button in the cabin goes to its floor, and E on the button beside a door calls the cabin there ([wiki](https://satisfactory.wiki.gg/wiki/Personnel_Elevator)). E anywhere else on it opens its floors. The doors close, and 0.5 s later the cabin moves at 8 m/s (`mSpeed` of `Build_Elevator`; the headers give 500 as 1 s for 5 m), waits 0.5 s and opens (`mDurationPauseBeforeMove`, `mDurationPauseBeforeDoorOpen`). It serves all floors ahead before it turns around, also one that was chosen on the way (`mLockedMovementDirection`), and a floor that is chosen twice is taken back unless the cabin is going there (wiki). Whoever is in it is carried, also in the air (`ForceMoveOccupyingPawns`). Guesses: that it moves evenly, and that the button of the floor it left stays lit until it arrives. It needs no power here, makes no sound yet, and the button outside has no light. Only what is seen moves: the file keeps the floor it had, `mHeightOfCabin`, so while something is in hand to build, the pointer goes through a cabin that is somewhere else |
| How a jump pad throws | So that the player lands where its arrows end, though the player falls 1.2 times as fast (`GravityScale`): the header says that the velocity is worked out for that place |
| How a landing pad catches | The speed is multiplied by 0.825 (`mDampeningFactor`) for each sixtieth of a second in the jelly. That is a guess. A fall from a jump pad then ends within 2.5 m, and the jelly is 4.4 m high |
| Speed in a hypertube | At least 45 km/h (`mMinPipeSpeed` 1250), and an entrance multiplies it by 1.2, also for each one in a row. The wiki measured 54, 65, 79, 95 and 114 km/h for one to five of them. On the level the player gets to 50 km/h and keeps what is above that (wiki). Slopes count with 1500 cm/s² (`mPipeGravityStrength`), W and S with 160 (`mPipeConstantAcceleration`). That uphill the speed stays above 45 km/h unless S is held is a guess. So is what a bend takes: 1.8 (`mPipeCurveDamping`) times 1 less the cosine of its turn, for each sixtieth of a second. `mPipeFriction` isn't used, as the wiki has no loss on the level |
| The way through a junction | Straight on in a branch, and to the left in a junction, until E is pressed. A junction keeps the choice for each side, and a branch forgets it when the player comes back through it (wiki). That the arrow around the way out is the game's own sign for it is a guess, and so are its color and place |
| The view in a hypertube | It turns with the tube, and the eyes are in its middle. Both are guesses |
| The sign of a railway switch | An arrow to the left, straight on or to the right. They are side by side in the texture `Icons` of its material, the front of the sign has its place in one in the second UV set, and the light is `SwitchEmissiveColour` by `Train sign strength`. With four tracks it is [blank](https://satisfactory.wiki.gg/wiki/Railroad_Switch_Control). That two tracks are always left and right, and three left, straight on and right, is a guess: the control only knows which track it is set to and how many there are (`FSwitchData`) |
| Christmas lights | 5 cm to either side and 0.15, from `SwingIntensity` and `Swingspeed` of their material. That they go to the sides was seen in its compiled shader. That 0.15 is swings per second, most in the middle and none at the ends, is a guess. So are one picture of lamps for every 1.4 m and their warm white, which is by eye from the icon |

## Only the game can settle these

- Is there a nudge distance limit? The Controls page says yes, the Build Gun page says no. The files have a
  message for it, but no number.
- Is the arrow at the front of a large blueprint larger? The files only name its least size, which the app always uses.
- Two blueprints with a pole or support at their very ends, end to end with Blueprint Snap: does the game refuse the second pole in the same place? The app does.
- How quickly flying slows down. The files give the acceleration, 10000 cm/s², but the friction is applied in code.
- Eye height when standing. The files give 90° for the field of view.
- Does a repainted blueprint load with the new swatch, on every kind of part? The header of `FFactoryCustomizationData` says yes:
  the colour slot isn't saved, but taken from the swatch when the part loads.
- Does looking at another part during a dismantle hold start the hold again?
- Does turning on the dismantle filter unmark parts of other kinds?
- How near is "near another machine" for guidelines? The app says 20 m from middle to middle. It lines up with the middle of
  foundations and walls, not their edges, only looks at parts within 1 m of the same height, and
  prefers connections to middles. Machines and walls in between stop a line to a connection, as the headers say, but not one
  between middles. What color are the lines between middles?
- How long is the piece of a belt or pipe that shows before the first click? The app shows 2 m, which count in the cost. Does a belt
  that can't end where the player points go there in red? The app does that.
- With a belt in hand, does the game offer a pole on top of another belt? The app does.
- Does N open the search while the build menu is open? In the app it doesn't.
- Can a row or a height be nudged, locked or turned after its first click? The app doesn't allow it. How far can the end of a belt or
  pipe be nudged? The headers say that the keys move its new pole (`GetNudgeHologramTarget`), and the app does that for each end.
- Which ways can stackable poles, shelves and barrier corners zoop? The files block none. The app stacks poles, and
  goes every way with the other two. Barriers may go front to back too, but how far apart isn't known.
- Signs in a row: do they go sideways and up, does every sign on the ground get a pole, and is the height of the poles set
  before or after the row? In the app they go both ways on a wall. On the ground they go sideways, each on a pole of the usual height.
- How near does a building have to be for its clearance box to show? The app says 4 m. Do belts, pipes, lifts and rails get
  a box? In the app they don't. Do boxes also turn red for a soft overlap? In the app only what refuses the part does. How
  strong the lines are is a guess too.
- Turn on Hologram Rotation Mode. In what steps does a machine turn with the player? In the app in the part's own, mostly 90°. Does "Spawn
  Facing Player" turn it again after each part that is placed? In the app it doesn't.
- Hold Ctrl over a machine with another one in hand. To which side does it move? In the app to the nearest one.
- When a material is applied, does the part keep its paint? The app keeps it.

[c]: https://satisfactory.wiki.gg/wiki/controls
[b]: https://satisfactory.wiki.gg/wiki/Construction_Tool
[d]: https://satisfactory.wiki.gg/wiki/Dismantle_mode
[p]: https://satisfactory.wiki.gg/wiki/Customizer
[h]: https://satisfactory.wiki.gg/wiki/Hover_Pack
[r]: https://satisfactory.wiki.gg/wiki/Blueprint_Designer
