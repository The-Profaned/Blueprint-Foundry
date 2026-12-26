# Building rules

What the game allows when you build in a Blueprint Designer, where each rule comes from, and what `src/rules` does with it. Checked on 25 December 2026 against game version 1.2.5.

**Sources**

- **Headers**: the game's own C++ headers and default values, as published in [SatisfactoryModLoader](https://github.com/satisfactorymodding/SatisfactoryModLoader/tree/0170e5feece4bebcb4baa2ec4806587300160285/Source/FactoryGame) (commit `0170e5f`, 21 November 2026). Function bodies are left out, and an asset in the game can override a default value.
- **Files**: the game's own part files: from the same repository's `Content/FactoryGame`, and compared with an installed 1.2.5.3. `tools/game-files/extract.py` turns them into `src/rules/placement.json`: size, clearance, connections, rotation step, grid and snapping flags for 590 parts, and into `src/rules/attachments.json`: the points where 88 parts attach to others. The points are the same in the installed game.
- **Saved**: seven blueprints that the game wrote (build 502094). Three are in `src/blueprint/fixtures`: `2-3 Balancer`, `2Belt Platform` and `Double rail`. The other four there were made for this repository from single parts out of the rest, with their data as the game saved it.
- **Worlds**: about 160,000 parts in three saved worlds of a player (save versions 46, 52 and 60, mods in some), and sign poles from three older ones. Read on 25 December 2026. They aren't in this repository.
- **Wiki**: the [official wiki](https://satisfactory.wiki.gg), read on 25 December 2026.

**Certainty**

- **High**: the game's own code or files say so.
- **Medium**: only the wiki says so, or it is a header default that an asset could override.
- **Low**: sources disagree, or the exact test the game runs is unknown.

A rule we are sure of gives an `error`. A rule we are not sure of gives a `warning`, so the editor never blocks something the game would accept because of a guess.

## Blueprint Designer

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Inside size is 4, 5 or 6 tiles of 8 m on each side: 32 m, 40 m and 48 m for Mk.1, Mk.2 and Mk.3 | Headers `TILE_SIZE = 800`; Saved `designerDimension` 4 and 5; [Wiki](https://satisfactory.wiki.gg/wiki/Blueprint_Designer) | High | yes |
| Blueprint coordinates start at the middle of the designer's floor, with the floor at height 0 | Saved | High | yes |
| A part must be fully inside | Headers `UFGCDIntersectingBlueprintDesigner`; Wiki | High | yes |
| Foundations, walls, pillars, beams, walkways, belts, and conveyor, pipe and sign poles may cross the edge. Power poles, stairs, corner walls and stackable poles may not | Headers `mAllowEdgePlacementInDesignerEvenOnIntersect` | High | yes, by origin and end points |
| A belt that bends out between two ends inside | Unknown | Low | warning |
| Boundary is 10 cm thick, and parts can reach that far past it | Headers `INTERSECT_THICKNESS = 10`; Saved (barriers 9.8 cm below the floor) | Medium | yes |
| Not allowed at any size: HUB, Space Elevator, Blueprint Designer, miners, Water Extractor, Oil Extractor, Resource Well parts, Geothermal Generator. Anything else that fits is allowed, portals too | Files `mBlacklistedDesignerBuildables` in `BP_BlueprintSusbystem`; [Wiki](https://satisfactory.wiki.gg/wiki/Blueprint_Designer) | High | yes |
| Too big for Mk.1: Particle Accelerator, Alien Power Augmenter, train stations and platforms. Too big for Mk.1 and Mk.2: Nuclear Power Plant, Quantum Encoder, which fits the Mk.3 only diagonally | Wiki | Medium | follows from size. By size the Nuclear Power Plant also fits the Mk.2 diagonally, which the wiki doesn't list |
| Too big for every designer: Radar Tower, 118 m high. The Giant FICSMAS Tree needs the Mk.3 | Files (clearance) | High | follows from size |
| Parts inside can't connect to parts outside | Headers `UFGCDDesignerWorldCommingling` | High | not needed, there is no outside |

## Grid, rotation and snapping

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Parts on a floor move on a 1 m grid, and power poles and street lights on a 50 cm grid | Headers and Files `mGridSnapSize`; Saved | High | yes |
| On a turned foundation, the grid and the part turn with it | Assumed | Medium | yes |
| Splitters and mergers sit 1 m above the floor, pipe and hypertube junctions 1.75 m, hypertube entrances 0.75 m | Saved | High | yes |
| Nudging moves 1 m, or half a metre with Ctrl | Headers `mDefaultNudgeDistance = 100`; [Wiki](https://satisfactory.wiki.gg/wiki/Construction_Tool) | High | yes, as `fine` |
| How far a part can be nudged | Wiki says no limit; [players](https://steamcommunity.com/app/526870/discussions/0/5540051992987628708) say about 8 m; Headers have an "exceeding max distance" failure | Low | no |
| Parts turn 90° at a time on a floor | Headers comment on `mUseGradualFoundationRotations`; Saved | High | yes |
| Foundations, pillars, poles, supports, junctions, floodlights, power switches and some others turn 45° at a time on a floor | Headers and Files `mUseGradualFoundationRotations` | High | yes |
| Wall outlets, wall supports, fans and signs turn 45° at a time, fences and beam connectors 15° | Headers and Files `mRotationStep` | High | yes |
| With Ctrl, a foundation on bare ground takes the 8 m grid | [Guide](https://primagames.com/tips/how-to-snap-to-world-grid-in-satisfactory) on the world grid | High in the world. That it is the designer's own grid inside one is a guess | yes |
| Foundations turn in 5° steps with Ctrl | Headers `mFineTuneRotationStep = 5`, not changed in Files. The wiki's 10° is wrong or old | High | yes |
| Signs, conveyor ceiling mounts, wreaths and snow dispensers turn in finer steps with Ctrl | Headers and Files `mAllowGranularRotation` | High that they do. 5° is a guess, taken from foundations. Most signs in Worlds fit it, some don't | yes |
| Foundations and ramps join edge to edge, with level surfaces where they meet | Files (sizes, `mElevation`, `mDisableSnapOn`); Saved ramps | High | yes |
| Pointing at the top or bottom quarter of a foundation's side stacks instead | Headers `mSnapVerticalHitZoneRatio = 0.25` | High | yes |
| Pointing at the top of a foundation whose nearest side is taken stacks on it | Assumed | Low | yes |
| Outer corner ramps (`UpCorner`, `Diagonal_02`) are high only at the back right corner, so their front and left are low. Inner ones (`DownCorner`, `Diagonal_01`) are low only at the back right corner, so their front and left are high. The other two sides slope | Heights of the four corners of the game's own models, 8 x 2 m size, with the turn that Files give each part | High | yes |
| Upside down corner ramps are flat on top | Same | High | yes |
| Walls and fences stand on the nearest edge of a foundation, go on beside, around the corner of and on top of other walls | Headers `GetFloorEdgeDirection`, `GetFloorEdgeOffset`; Wiki | High that they do, medium on which spot wins | yes |
| The Industrial and Modern Railing have sloped versions for ramps and stairs that climb 1, 2 or 4 m, each a part of its own, 8 m long and built with the level one's recipe. They climb towards their own +Y. The industrial ones have a left and a right version, for the two ways round | Headers `mAngledVariants`, `SelectWallVariantForElevation`; Files (names, `mElevation`, models); Worlds (about 670, nearly all industrial, all this way round and with the level one's recipe) | High. A guess on roofs, and on rows | yes, in `onSlope`. A row of them goes on climbing |
| Tilted walls stand on their origin and lean 8 m towards +X | Files (model size) | High | yes |
| Outlets, fans, signs and pipe supports lie flat against a tilted wall. Conveyor wall mounts, ceiling mounts and wall holes don't go on one | Files `mAngularDepth`, `mCanSnapToAngularWalls` | High on which, medium on the exact spot | yes |
| Corner walls and roof corners fill the tile next to a wall or roof. They can't stand alone | Files `FBPR_MustSnap` | High | snapping yes, standing alone is not flagged |
| Walkways join on their open sides, and ramps change the height by their elevation | Files `mDisableSnapOn`, `mElevation` | High | yes |
| Stairs start or end level with the surface next to them | Files (size) | Medium | yes |
| Pillars and stackable poles, shelves and storage stack | Files `mSize`, `mStackHeight = 200`, clearance | High | yes |
| Wall fittings sit on a 1 m grid on the wall, facing out. Pipe supports sit 25 cm lower, and signs 50 cm out | Headers and Files `mSnapAxis`, `mWallSnapOffset`; Worlds (8 signs at 50 cm, but one design that repeats 4,000 times has 30 cm) | Medium | yes |
| The wheel turns outlets, fans, signs and pipe supports on a wall. Conveyor fittings and floodlights stay upright | Files `mRotationStep`, `mIsWallRotationAllowed` | High | yes |
| Some sides of foundations take no wall fittings, such as the slopes of ramps | Files `mDisableAttachmentSnapOn` | High | yes, `noFittingsOn` in `placement.json` |
| Pumps, valves and junctions stand 1.75 m above a floor, level with pipes on supports. They go on walls too, where the wheel turns them | Saved (height); Wiki (walls) | High on the height. On a wall the distance is a guess: 1.75 m as well | yes |
| Fluid buffers stack on their own kind | Files (same class, clearance snapping) | Medium | yes |
| On the side of a foundation they sink in 20 or 30 cm | Files `mFoundationSnappingInset` | High | yes |
| Zoop places up to 10 at once | Headers `mMaxZoopAmount = 9` extra; Wiki | High | no, an editor tool |
| Parts attach at points of matching type, facing each other: beams, pillars, supports, walkways, stairs, storage boxes on shelves, ceiling mounts, and signs on machines when they aren't too big. The pointer may be 5 m away, 50 m for beam supports and 100 m for signs | Files (`FGAttachmentPointComponent`, `mAllowedAttachmentPointSnapTypes`, `mMaxSignSize`), Headers `mAttachmentPointSnapDistanceThreshold` | High on the points, medium on which one wins (nearest to the pointer) | yes |
| Beams go on straight from the end of another beam, or leave its centre line from the side pointed at, in 1 m steps | Files (beam points); Saved (beams start on other beams' centre lines and exact ends) | High that they start there, low on the steps | yes |
| Elsewhere a beam stands up from what is under it, and sticks out of walls and the sides and undersides of foundations | Headers `CreateVerticalBeam`, `mNeedsValidFloor = false` | Medium. With `fine` it lies down | yes |
| Beam connectors sit on the centre line of a beam. Signs, fans, outlets and pipe supports go on the faces of beams and pillars, beam supports on the faces of pillars | Files `mBeamSnappingMode`, `mPillarSnappingMode`; Saved (all but 4 of 27 connectors) | High. Low on the steps along a beam: 10 cm for connectors, 1 m for the rest | yes |
| Beam supports and connectors stand straight out of walls, undersides and pillars | Headers `mSnapAxis = Z`; Saved | High. Eight supports face into a frame pillar instead | yes |
| Floor holes sit in the middle of the floor's thickness, on the 1 m grid, and save that thickness | Headers (`BuildStaticMeshes` stacks the hole from half the thickness below its origin to half above it; `mSnappedBuildingThickness`; one foundation at a time) | High on the height, medium on the grid. How they go through ramps isn't known | yes, on flat foundations |
| Ladders go on above or below another ladder, and stand against walls and the sides of foundations. Their own X axis points away from it. They stand 50 cm from the middle of a wall and 10 cm from the side of a foundation, on steps of 1 m along it. Pointing at the lowest 40% puts them at the foot | Headers `mLadderBottomSnapThreshold = 0.4`; [Wiki](https://satisfactory.wiki.gg/wiki/Ladder); Files (model size); Worlds | High that they do, high on which way they face and on the distance, medium for the distance on walls (5 ladders, all in one older world), low on where the height starts | yes |
| Elevator stops go on an elevator's shaft only, in 1 m steps, turning 90° at a time, at least 5 m apart and 25 at most | Headers `UFGCDMustSnapElevator`, `STEP_HEIGHT`, `TOTAL_FLOOR_HEIGHT`, `MAX_NUM_FLOORS`; Files (its messages) | High on needing an elevator and the number, medium on the steps | yes |
| An elevator is built with a stop at both ends: the first click places one, the second sets how far above or below it the other is, 5 to 196 m. `mHeight` is 4 m more, and `mFloorStopInfos` lists the stops from low to high, named after their height | Headers `mChildFloorStops[2]`, `MIN_ELEVATOR_HEIGHT`; Files `mMaxElevatorHeight`; Worlds (5 elevators with 13 stops; the list of the one from 1.2 is the same as ours, field by field, and the others name and place their stops as we do); Wiki (patch 1.1.0.5 mentions building one from top to bottom) | High. Medium on the wheel turning only the second stop, low on the cost, which counts every metre | yes, in `src/editor/elevators.ts` |
| A new elevator is saved without its cabin (`mElevatorCabin`) | Headers: `mHeightOfCabin` is "Saved so the Cabin can be spawned at the correct location" | Medium | yes |
| The elevator's list decides which elevator a stop belongs to: after every edit it has the stops that stand on its shaft. A stop keeps its own name, and one named after its height gets the new height. Stops go along when their elevator is moved, copied, mirrored or repeated, and poles go along with their sign | Headers (the stop's `mElevator` isn't saved, and is set again "in PostLoadGame if coming from a save"; `GetChildDismantleActors`). Moving parts isn't in the game, so what goes along is our choice | High on the list | yes, in `src/editor/settle.ts` |
| Pointing at a stop that is already there turns it, unless it already faces that way | Headers `mUpgradedFloorStop`; Files (its message) | High | yes |
| Elevators may clip into other parts, with a warning | A guess: the game works out their space in code | Low | yes |
| Ceiling lights hang from the underside of a foundation, turning 45° at a time | Files (model hangs down from its origin), `mUseGradualFoundationRotations` | High. How they behave elsewhere isn't known, such as under the slope of an upside down ramp | yes |
| Wall floodlights go on walls and the sides of foundations | Files `FHMT_Wall`; [Wiki](https://satisfactory.wiki.gg/wiki/Lights) | High | yes |
| Stations and platforms join end to end, 16 m from middle to middle, either way round. All but stations need a neighbour | Files (`FGTrainPlatformConnection` at ±8 m, `mRequireSnapToPlatform`) | High | yes, a lone platform gives a warning because its neighbour may have been taken away |
| Buffer stops close the free end of a track | Files (their track connection), Headers `AFGRailroadAttachmentHologram` | High | yes |
| Tracks, buffer stops and signals go on the end of a train station or platform as on any track | Saved worlds (a platform's own track is a track part with the same connections) | High for tracks, medium for the others, which no saved world has at a platform | yes, at the end nearest to where the platform is pointed at |
| Signals stand at an end of a track, or cut it in two where they are pointed at, on the side pointed at | Headers (`mSnappedConnection`, `mSnappedRailroadTrack`, `mSnappedDistance`, `ShouldBeRotatedToOtherSide`), Files (the post stands 4.5 m to the right) | High that they go on both, low on which way they face | yes |
| Signals have two build modes, for a post on the right or the left of the track. A signal that takes another's place keeps its side, and a copied one brings its mode | Headers `mBuildModeLeftHanded`, `SampleBuildGunMode`, Files (`mLeftHandedTransform`, 4.5 m to the left) | High, medium on keeping the side | yes. The left one is drawn with its own model, `mLeftHandedMesh`, or without one as the right one's mirror image |
| A track that starts or ends at a joint, or in the middle of another track, branches off. The other track is cut in two there, and a switch control comes with it | Headers `TryPlaceSwitchControl`, `mSnappedRailroadTrack`, `Split` | High | yes (`railways.canBranch` turns it off) |
| It goes on in the direction that leads to its other end | Headers `mAllowAutomaticSnappedDirectionFlipping` | Medium | yes. The wheel doesn't flip it |
| Up to three tracks go on from one end, saved from left to right. Only one side of a joint branches here. The branches don't name each other | Headers `MAX_NUM_SWITCH_POSITIONS = 3`, `SortConnections`; Worlds (202 of 204 switches, and one with three branches) | High. The game itself probably allows both sides since version 1.1: Headers have a save version called `BackToBackRailroadSwitches`, from when a control got a list of ends. None is in Worlds, so how one is saved isn't known, and we don't make them | yes, on one side |
| A switch control names one end, the one that parts, also where other tracks end in the same spot | Worlds | High on one, a guess for the spots that are shared | yes |
| Signs go beside, over or under another sign, in one plane with it | [Wiki](https://satisfactory.wiki.gg/wiki/Signs) (Patch 0.5.0.0); Headers `mSignToSignOffset` | High. That their middles line up is a guess | yes |
| A storage box on a shelf only turns right round | Headers `mFlipSnappedDirection` | High | yes |
| A switch control can't be picked or dismantled by itself | Headers `CanBeSampled`, `CanDismantle`, `ShouldBlockDismantleSample`; [Dismantle mode](https://satisfactory.wiki.gg/wiki/Dismantle_mode) | High | yes, in Unreal |
| E on a switch control sets it to its next track | Headers `OnUse`, `ToggleSwitchPosition` | High. That the last goes back to the first is a guess | yes, in Unreal (`turnSwitch`) |
| The switch control goes when its last branch does | Headers `RemoveControlledConnection` (`dismantleWhenCleared`) | High | yes |
| Parts that go on a wall, ceiling, building, track, platform or elevator are refused anywhere else, with the game's own message | Headers (hologram classes), Files (its text table, `mCanSnapToFoundationFloor`) | High | yes, in `missingAt`. The Unreal designer blocks them |
| Conveyor poles, pipe and hypertube supports and ladders take a second click: the first puts them down, looking up or down sets the height | Wiki; Headers (build steps) | High that they do, medium that the height nearest to the pointer is taken | yes, in `src/editor/setting.ts` |
| Ladders have 1 to 10 pieces of 2 m, saved as `mNumSegments`, and each piece costs the same | Files `mMaxSegmentCount`; Headers `GetBaseCostMultiplier`; Worlds | High. Older worlds have up to 19 pieces | yes, up and down (`mCanDragUp`, `mCanDragDown`). A guess: going down, the first piece stays where it is, and a ladder can't be dragged into the one it goes on from |
| On a floor or under a ceiling a sign gets a pole of its own, saved in the sign's `mSignPoles`. The sign stands `mPoleOffset` in front of it, at the pole's height, and both are dismantled together | Headers `mSignPoles`, `ESignHologramBuildStep`; Files (which pole, offset and thickness for each sign); Worlds (17 hanging signs) | High for hanging ones, medium for standing ones, which Worlds doesn't have | yes, on the floor and on foundations, in `src/editor/signs.ts` |
| Ctrl lays a sign flat instead | Wiki | High that it does, low on how deep it sits | yes |
| Floodlights turn their lamp 30° to 90° with the wheel after the first click, saved as `mFixtureAngle`. Jump pads go from 0° to 90°, saved as `mLaunchAngle` | Wiki; Files (defaults of 50° and 30°); Headers (a jump pad starts at 45°) | High on the range and steps of 5°, low on the finer steps with Ctrl | yes. The model doesn't tilt yet |
| After the first click, looking up or down with Ctrl held tilts pipe and hypertube supports, saved as `mVerticalAngle`. Without Ctrl it sets the height | Files (the option Controlled X Axis Rotation, on by default); Headers `mCanAdjustVerticalAngle`; Worlds (three at 22.5°, the rest level) | High on the keys, low on steps of 22.5° and on the angle being that of the look | yes. With the option off the two swap (`freeTilt` in the helper; in the Unreal app, "Tilt pipe supports" in the settings). That off means a plain swap is medium: the texts only say what on does. That it stays level until the look has moved by half a step since the first click, or since Ctrl was let go, is a guess |
| Floor steeper than 35° is refused (85° for foundations) | Headers `mMaxPlacementFloorAngle` | High on the angles, medium on which parts are left out | yes, in `missingAt`, where the pointer knows the surface. Not for what goes on walls, lines or other parts, nor for shelves, storage boxes and water extractors (`mNeedsValidFloor`). The web editor doesn't tell |
| With Ctrl, a building that stands in another one's space moves out until it is right beside it. The option Automatic Clearance Separation does that without Ctrl | Files (the option's text, off by default; `mUseBuildClearanceOverlapSnapp`); Headers `HandleClearanceSnapping`, `SnapToClearanceBox` | High that it does, low on which side it goes to and on it lining up there too | yes, in `src/rules/aside.ts`, for the Unreal designer |
| Options: One-Click Build (letting go is the second click), Hologram Rotation Mode (static, turned with the player when taken, or always) and Relative Rotation to Player (0° or 90°) | Files (their texts and values) | High on what there is, medium on turning in the part's own steps | yes, in the Unreal designer |

## Overlap

Most parts have clearance boxes in their files. The parts catalog's boxes are used first, then the ones in `placement.json`.

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Two default boxes that overlap are refused | Headers `EClearanceType` | High | yes |
| A soft box may overlap, with a warning | Headers; `UFGCDEncroachingSoftClearance` is marked soft | High | yes |
| "Block everything" boxes refuse soft ones too | Headers | High | yes |
| No warning for two soft boxes when one is set to ignore that | Headers `SCOR_IgnoreBothSoft` | Medium: one box may be enough, or both may need it | yes, one is enough |
| An identical part in the same place is refused | Headers `UFGCDIdenticalOverlappingBuildable` | High | yes, within 1 cm, but not for switch controls, as two switches can be in one spot |
| Overlaps up to 1 cm count as touching | Assumed, because saved positions drift by about 0.02 cm | Low | yes |
| Parts joined by a belt or pipe don't block each other | Headers `GetIgnoredClearanceActors` | Medium | yes |
| Belts, pipes, hypertubes and lifts take up space along their length, and never block | Headers `CreateClearanceData`, sizes missing; [Wiki](https://satisfactory.wiki.gg/wiki/Build_clearance): belts and pipes have soft clearance | High for belts and pipes, medium for the others. Low on the size, taken from how wide they are drawn | yes, as a warning while placing, but not for a touch of 5 cm or less, for what holds the line, for a support stacked on that, or for tracks |
| Overlap warnings are for the part being placed, not for parts that already stand | Assumed | Medium | yes |

## Marks at connections

The meshes and colors are the game's own. Without them in the models folder, nothing is shown.

| Rule | Source | Certainty | In code |
| --- | --- | --- | --- |
| A machine's hologram has a plate 0.5 m and arrows 2 m out from each belt connection. The arrows are orange and point in at inputs, and green and point out at outputs | Measured in the wiki's pictures | High on what shows, to about 10 cm on where | yes in Unreal |
| Splitters and mergers have no plates, and their arrows are 1.5 m out | Same | Same | yes in Unreal |
| Pipe connections of machines have a round plate and arrows, as far out as for belts | Files for the mesh, assumed for the place | Low on the place | yes in Unreal |
| Pumps and valves only have arrows, 2 m over their output | Headers `mProducerArrowRelativeLocation` and a picture | High | yes in Unreal |
| Holograms have a yellow bolt at each power connection, and poles have one | Pictures | High for one connection, medium for more | yes in Unreal |
| Buildings near the hologram show arrows at the belt and pipe connections that are still free | Pictures; Headers `mConnectionComponents` | High, low on how near | yes in Unreal, as near as for clearance boxes |

## Belts

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Longest is 56 m, along the curve | Headers `mMaxSplineLength = 5600.1` | High. The [wiki](https://satisfactory.wiki.gg/wiki/Conveyor_Belts) says straight-line distance | yes |
| Shortest is about 0.5 m | Wiki ; the shortest in Worlds is 1.39 m, and nearly all are 2 m or more | Medium | yes |
| Steepest is 35° | Headers `mMaxIncline = 35`; Wiki | High on the number, low on where it is measured | end to end between points gives an error, steepest spot a warning |
| Bends have a 2 m radius | Headers `mBendRadius = 199`; Saved | High that the game draws them so | tighter gives a warning |
| Only bends seen from above count | Saved: a belt with a 64 cm vertical bend | Medium | yes |
| Belts start and end with a 1 m straight when they also turn | Saved | Medium | no, not a limit |
| Items go in at `ConveyorAny0` and out at `ConveyorAny1` | Saved | High | yes |
| An output joins an input, one belt per connection | Headers `UFGCDBeltConnectionMismatch`; Saved | High | yes |
| Splitters can't sit on a sharp curve: at most 3° of turn within 2.4 m | Headers `mMaxValidTurnAngle = 3`, `mMaxValidTurnOffset = 240` | High on the numbers, medium on how the turn is measured | yes |

## Splitters, junctions and pumps on a line

These are in `src/rules/onLine.ts`. `src/editor/onLine.ts` cuts the line.

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Splitters and mergers go on a belt, and pumps, valves and junctions on a pipe. The line is cut in two and joined to both sides | [Splitter](https://satisfactory.wiki.gg/wiki/Conveyor_Splitter), [pump](https://satisfactory.wiki.gg/wiki/Pipeline_Pump) and [junction](https://satisfactory.wiki.gg/wiki/Pipeline_Junction) on the wiki; Headers `Split`, `Splice` | High | yes |
| The pieces end at the part's own connections, 1 m from the middle of a splitter | Saved: every joint | High | yes |
| A hypertube junction leaves out 5 m of the tube | Files `mPipeSpliceLength = 500`; Saved: joints 21 cm past the connection | High | yes |
| The hypertube's Y junction goes only on the end of a tube | Files `mAllowSnapToPipeline = false` | High | yes |
| A line drawn to or from a support that already holds the free end of another joins that one | Saved (the only two meeting on a support are joined) | High for tubes, assumed for belts and pipes | yes |
| A hypertube entrance goes on the free end of a tube, turned back along it, also when the support there is pointed at | Saved (every entrance with a tube); [Wiki](https://satisfactory.wiki.gg/wiki/Hypertube_Entrance) for the support; Headers `AFGPipePartHologram::SnapToConnection` | High | yes |
| An entrance and a hypertube junction can meet without a tube between them. No other two parts on a pipe or tube do | Worlds (4 of them, and none among over 3000 other pipe joints) | High on the first, medium on the second | yes |
| They leave the grid, and lean with a sloped line | Wiki for the grid, assumed for the lean | Medium | yes |
| On a free end they join the line there | Headers `mSnappedConnection` | High that they do, low on how near the end | yes, where there is no room for a piece |
| Pipes: at most 3° of turn within 1.4 m | Headers `AFGPipeAttachmentHologram` | High on the numbers | yes |
| The shortest piece that stays is 0.5 m of belt or 1 m of pipe or tube | Files `mMinimumPipeSplitRemnantLength` for tubes, the shortest line for the others | Medium | yes. A part moves away from an end that is taken |
| The wheel turns a pump, valve or hypertube junction the other way round, and a pipe junction around the pipe | Wiki for pumps; Headers `mRotationAxis`, `mIncrementSnappedConnectionOnScroll` | Medium | yes |
| Pumps, valves and hypertube junctions take a second click, before which the wheel turns them around the pipe | Headers `mHasPipeRotationBuildStep` | High on the step, low on the size of a turn | yes in Unreal. The page builds with the first click |
| A pump lifts from its own height: 20 m for Mk.1, 50 m for Mk.2. While it is on a pipe, a ring stands where the pipe behind it gets that high, on every branch, through at most 5 junctions and 100 m of pipe | [Head lift](https://satisfactory.wiki.gg/wiki/Head_lift) and its film; Files `mDesignPressure`; Headers `mMaxJunctionRecursions`, `mMaxTraversalDistance` | High | yes in Unreal, with a small ring that runs there at 20 m a second |
| The rings of the other pumps on that pipe show too, and a pump snaps to them | Headers `AFGPipelinePumpHologram` | High on the snapping, low on how near (1 m here) | yes |
| A throughput monitor goes only on a belt, which stays whole, with at most 10° of turn within 0.6 m | Headers `AFGSplineBuildableSnapHologram`; Files | High | yes |
| On a lift, a splitter or merger becomes another part, with a connection above, one below and one on each side. All five kinds have one | Files `FGHologramOverride_ConveyorAttachment_FloorToLift`; Worlds (6 of them) | High | yes. Pointing at a lift swaps it in Unreal. The page doesn't |
| The lift is cut at the part's origin, at any height, not only whole metres, and both pieces turn as its output did | Worlds; the same sample from 1.2.6 | High on the first, medium on the second (one lift had an input that looked another way) | yes |
| A lift drawn on from the part starts at its connection, 0.5 m over the origin | Worlds (2 of them) | High for splitters, assumed for joining a lift's free end | yes |
| Neither piece of a cut lift has a head inside the part (`mOutputMeshDisplayMode` of the one going in, `mInputMeshDisplayMode` of the one going on) | Worlds (6 of 6) for the one going in; a Smart Splitter put in a lift going up in 1.2.6 (`src/editor/fixtures`) for both; Headers `BuildStaticMeshes`, which leaves out the same 1 m at either end. How the game marks a free end after the splitter is dismantled isn't known | High going up, medium going down | yes |
| Its sides look the same way as the lift's output or straight back, until the wheel turns it 90° at a time | Worlds for the first (6 of 6), assumed for the wheel | Low on the wheel | yes |
| Each piece of the lift is at least 2 m | Assumed, as for whole lifts. The game has its own number (`mMinimumHeightWithVerticalConnection`) | Low | yes |
| Order of `mSavedDirections`: into it, out of it, then the sides | Worlds: five splitters going up and one merger going down | Low for the other two cases | yes |

## Conveyor lifts

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Highest is 48 m | [Wiki](https://satisfactory.wiki.gg/wiki/Conveyor_Lifts) | Medium | yes |
| No height limit between two floor holes | Wiki | Medium | yes |
| Lowest is 2 m. From a floor hole it is half the floor's thickness plus 1 m going up, or plus 2 m going down | Worlds (1,361 lifts up and 778 down without a hole, about 1,900 at one); the wiki's 4 m is wrong or out of date | High | drawing stops at 2 m |
| Before the first click a lift already stands where it would start, and the wheel turns it | Wiki (patches 0.1.9 and 0.7.0.6 name the hologram's arrows and its first step); Headers `AFGConveyorLiftHologram` (it makes its own meshes and has a `mTopTransform`) | High that it does, low on its height, shown as the lowest lift going up | yes |
| Height changes 1 m at a time | Wiki | Medium | yes, while drawing. Up to a connector it goes all the way |

## Hypertubes, railways and beams

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Longest hypertube is 100 m | Files `mMaxSplineLength = 10000` | High | yes |
| Tightest hypertube bend is 75 cm, as for pipes | Files (the hypertube's hologram is the pipe's, and leaves `mMinBendRadius = 75`); tightest in Saved is 2.9 m | High | yes |
| Hypertubes are built with 3 m bends | Files `mBendRadius = 300`; Saved | High | exported for drawing |
| Longest track is 100 m | Headers `mMaxLength = 10000` | High | yes |
| Shortest track is 12 m, also for the pieces of one that is cut | [Wiki](https://satisfactory.wiki.gg/wiki/Railway); Worlds (no shorter one, with about 200 branches) | High | yes |
| The first 18 m cost one of each item, and each further 12 m one more | [Wiki](https://satisfactory.wiki.gg/wiki/Railway) | High | yes, in `src/blueprint/costs.ts` |
| No branch right beside a train station or platform | [Wiki](https://satisfactory.wiki.gg/wiki/Railway) | High | yes |
| Steepest track is 25° | Headers `mMaxGrade = 25`, not changed in Files | High on the number, medium on how it is measured | end to end gives an error, part of the track a warning |
| Tightest track bend is 15 m | Files `mMinBendRadius = 1500` | High on the number, medium on how it is measured | tighter gives a warning |
| Longest beam is 40 m | Files `mMaxLength = 4000` | High | yes |
| The first click sets where a beam starts, the second its direction and length, in Default, Diagonal or Freeform mode | Headers (build steps and modes) | High | yes, in `src/editor/beams.ts` |
| Of beams that look the same from where the player stands, such as up and away, the one that ends nearest to what is pointed at is meant, or else the shortest | Assumed | Low | yes |
| Default goes along the axes and Diagonal also halfway between them, in whole metres. Freeform ends exactly on what is pointed at | Saved (lengths are whole metres except on slanted beams) | Medium | yes |
| The wheel rolls a beam 15° at a time after the first click | Saved (rolls of 15° and 30°) | Low | yes |

## Pipes

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Longest is 56 m | Headers `mMaxSplineLength = 5600.1`; [Wiki](https://satisfactory.wiki.gg/wiki/Pipelines) | High | yes |
| Shortest is 1 m | Wiki. Headers have `MINIMUM_HOLOGRAM_LENGTH = 200`. The shortest in Worlds is 0.94 m | Medium | below 1 m gives a warning |
| Tightest bend is 75 cm | Headers `mMinBendRadius = 75`; Saved has 85 cm | High | yes |
| No slope limit | Headers have none; Saved has a vertical pipe | High | yes |
| Pipes with different fluids can't join | Headers `UFGCDPipeFluidTypeMismatch` | High | no |

## Build modes of lines

**Holograms** are the game's own placement assets (`Holo_ConveyorBelt`, `Holo_Pipeline`, `Holo_PipeHyper`, `Holo_ConveyorLift`, `Holo_RailroadTrack`), read from an installed 1.2.6. Function bodies can't be read there, so exact shapes are only as sure as the notes below.

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Belts have Default, Straight and Curve | Holograms; [Wiki](https://satisfactory.wiki.gg/wiki/Conveyor_Belts) | High | yes |
| Pipes have Auto, Auto 2D, Noodle, Horizontal to Vertical, Curve and Straight | Holograms; [Wiki](https://satisfactory.wiki.gg/wiki/Pipelines) | High | yes |
| Hypertubes have the same without Straight | Holograms (the hypertube's leaves `mBuildModeStraight` empty); [Wiki](https://satisfactory.wiki.gg/wiki/Hypertube) | High | yes |
| Lifts have Default and Reversed | Holograms; [Wiki](https://satisfactory.wiki.gg/wiki/Conveyor_Lifts) | High | yes |
| Tracks have no build modes. Holding Ctrl keeps them straight | Holograms (none set), Headers `mStraightMode`; [Wiki](https://satisfactory.wiki.gg/wiki/Railway) | High on both, low on where the end goes: the app moves a loose end onto the line the track starts along | yes |
| The names are the game's English ones | Files (its text table, `Player_UI`) | High | yes |
| The order is the one above | Headers (order of the fields) and Wiki agree. The code that lists them can't be read | Medium | yes |
| A chosen mode stays for the next line, and is shared between parts of one category | Headers `mBuildModeCategory` | High | kept until another part is chosen |
| Straight makes straight runs with 90° corners, and an S between ends that face the same way a few metres apart | Wiki; Headers `Build90DegreeSpline2D` | High that it does | yes |
| Straight bends with the usual radius, an S turns halfway, and a belt climbs on its longest run | Assumed | Low | yes |
| Where 90° corners don't fit, Straight goes as in Default or Auto. A loose end turns itself so that one corner reaches it, and the wheel turns it by 90° | Assumed | Low | yes |
| Straight pipes steer around what is in their way | Wiki | Medium | no |
| Auto 2D bends level with a 1.99 m radius, for hypertubes too, and climbs between the bends | Headers `mBendRadius2D = 199`, not changed in Holograms, "should be in sync with conveyors" | High on the radius. The wiki also says that both ends must be equally high, which the app doesn't ask for | yes |
| Auto 2D can't start or end upright | Assumed | Low | yes |
| Noodle is a loose curve made from the directions of both ends | Headers `BuildTangentBasedSpline3D`; Wiki | High that it is, low on its strength: the app takes the distance between the ends, as tracks do | yes |
| Horizontal to Vertical runs level from the first click, then upright, then level to the end | Headers (comment on `BuildBendHorizontalBendVerticalBendDefinedSpline`); Wiki | High | yes |
| Its upright run stands one bend and 1 m before the end, and it goes as in Auto when the height is less than two bends | Wiki, without numbers | Low on the numbers | yes |
| A connector decides which way a lift runs. Only without one does Reversed run it towards the first click | Wiki | Medium | yes |

## Power lines

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Longest is 100 m, or 300 m between two Power Towers | Headers `mMaxLength = 10000`, `mMaxPowerTowerLength = 30000`; [Wiki](https://satisfactory.wiki.gg/wiki/Power_Lines) | High | yes, between the connection points |
| A 300 m line needs the top connection of both towers | Headers and Files `PCT_PowerTower` | High | yes |
| Poles take 4, 7 or 10 lines (Mk.1 to Mk.3), towers 3 at the top and 4 at the foot | Files `mMaxNumConnectionLinks` | High | yes |
| Most buildings take one line, and two once daisy chaining is researched (version 1.2), so power goes from machine to machine | Files and Headers `mAllowDaisyChaining`; [Wiki](https://satisfactory.wiki.gg/wiki/Power_Lines) | High | yes, two are always allowed, as a blueprint can be made for later. A player without the research (Upgraded Power Connectors, in the MAM) may not be able to build it |
| Lights and Power Storages take two lines without it. The old jump pads and the elevator itself take one | Files `mMaxNumConnectionLinks` | High | yes |
| The two sides of a switch, a lights control panel or a double outlet can be joined to each other. No other building can be connected to itself | [Wiki](https://satisfactory.wiki.gg/wiki/Power_Lines) | High | yes |
| One line between the same two connections | Headers `UFGCDWireConnectionAlreadyExists` | High | yes |
| Lines pass through anything | Wiki | Medium | yes |

## Supports under lines

What a line puts up at an end that is on no connector. In `src/editor/supports.ts`. "Installed game" is the default recipes and flags in the 1.2 hologram files.

| Rule | Source | Certainty | In code |
|---|---|---|---|
| A loose end on the floor gets a conveyor pole, pipeline support or hypertube support, and its height is then set as a step of its own, at both ends | Headers `ESplineHologramBuildStep` (`FindStart`, `AdjustStartingPole`, `PlacePoleOrSnapEnding`, `AdjustPole`); Installed game `mDefaultConveyorPoleRecipe` and the like | High | yes |
| Conveyor poles are 1, 3, 5 or 7 m high, the other two 1.75, 2.75, 3.75 or 4.75 m | Installed game | High | yes, the one nearest to the pointer. That it is the nearest is medium (`GetBestPoleVariationForHeight`) |
| `mHeight` is saved unless it is 100, its default: left out on the shortest conveyor pole, 175 on the shortest of the others | Saved; Worlds; Headers `mHeight` | High | yes |
| Taller poles also save `mSelectedPoleVersion`: 1, 2 or 3 | Headers (saved, one byte); Worlds (3 m with 1, 5 m with 2, 7 m with 3) | High | yes |
| A pole that already stands there is used as it is, at its own height | Headers `mSnappedPole` in the build steps | Medium | yes |
| The pole turns to the line, 45° at a time, and the wheel turns both | Headers `mUseGradualFoundationRotations` | High on the steps, low on which way it starts | yes |
| Machines and other parts that aren't walls, foundations, beams or pillars count as floor, but nothing stands on the upright sides of machines | Assumed for the tops; Headers `UFGCDInvalidFloor`, which pole holograms don't override, for the sides | Low, medium for the sides | yes |
| A line runs straight through a wall hole, also through those that are part of a wall, instead of getting a support | Files (snap points of the walls) | High. That it has to be pointed at within 1 m is a guess | yes |
| A loose end on a wall or the side of a foundation gets the wall support, with the line's end at its snap point, 2 m out | Installed game `mDefaultConveyorWallPoleRecipe`, `mDefaultPipelineWallSupportRecipe`; catalog points marked `snapOnly` | High | yes |
| The line runs along the wall there. The wheel turns pipe and hypertube supports 45° at a time, and conveyor ones not at all | Installed game (`mIsWallRotationAllowed`, direction of the snap points) | High. Low on the way it first points, taken towards the other end, and that turning on flips it | yes |
| A belt on the underside of a foundation gets the ceiling mount | Installed game `mDefaultConveyorCeilingPoleRecipe` | High | yes |
| So does one on the level underside of a ramp, where pipes get their wall support | Files `mDisableAttachmentSnapOn` (only the slope); pipe supports under a ramp in saves | High. Under slopes nothing is put up, and whether the game hangs something from those that don't forbid it isn't known | yes |
| Pipes and hypertubes have no ceiling support of their own, so they get their wall support there | Installed game (no such recipe; `mCanSnapToFoundationCeiling` on the wall supports) | High that it can hang there, low that the line picks it, and on how deep it sinks in | yes |
| Leaning walls and spots a support can't reach hold nothing | Installed game for conveyor supports; assumed for the others | Low | yes, with a message |
| A power line that ends on a surface puts up a pole there, or an outlet on walls and undersides, and joins it. The next line starts from it | Installed game `mDefaultPowerPoleRecipe`, `mDefaultPowerPoleWallRecipe`; Headers `mPowerPole`, `mPowerPoleWall` | High on walls and floors, low on undersides | yes |
| That pole has the mark and the turn of the one that the line comes from, and an outlet is as double. From anything else it is a Mk.1 | [Wiki](https://satisfactory.wiki.gg/wiki/Power_Poles) | High for poles, medium for a pole after an outlet | yes |
| It starts at a connector only | Headers hold one pole for a power line, but two for a belt; [Wiki](https://satisfactory.wiki.gg/wiki/Power_Poles), which speaks of the second end only | Medium | yes |
| Pointing at a pole or machine takes its nearest free connector, and never puts a pole on it | Assumed | Medium | yes |

## Upgrading while drawing

In `src/editor/upgradeLine.ts`.

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Pointing a belt, lift or pipe at one of another mark before the first click changes that one instead, and keeps its shape, connections and paint | Headers `TryUpgrade` | High | yes |
| An open connector under the pointer comes before upgrading | Assumed | Low | yes |
| Pipes with and without flow indicators change into each other the same way | [Pipelines](https://satisfactory.wiki.gg/wiki/Pipelines); Headers: `mUpgradedPipeline` takes either | High | yes |
| A power line and FICSMAS lights change into each other | Headers `mUpgradeTarget`; [Wiki](https://satisfactory.wiki.gg/wiki/Power_Line) (Patch 0.3.7.2) | High | yes |

## Putting a part in the place of another

Pointing at a placed part with one of the same kind. In `src/editor/replace.ts` and `src/editor/intoWire.ts`, and in the Unreal designer only.

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Power poles and wall outlets change their mark, and keep their power lines. It is refused if too many are attached | Headers `TryUpgrade`; Wiki | High. That it is refused is medium | yes |
| Single outlets don't become double ones | Assumed | Low | yes |
| Power switches and priority switches take each other's place, and so do block and path signals | Headers `mUpgradeTarget` | High | yes |
| The new part takes over the settings that it has too: a switch's name and whether it is on, and a splitter's rules. A Smart Splitter only takes the first rule of each output | No source found. The headers give power switches a `ConfigureActor` of their own beside `mUpgradeTarget`, and splitters a `SetSortRules` | A guess | yes |
| With Ctrl, a splitter becomes a Smart or Programmable one, and a merger a Priority Merger, and back | Headers; [Wiki](https://satisfactory.wiki.gg/wiki/Conveyor_Splitter) | High for splitters, medium for mergers | yes |
| With Ctrl, a splitter becomes a merger and back while nothing is joined to its sides | Wiki (Patch 0.8.2.0) | High | yes |
| With Ctrl, flat walls, windows, doors and gates take each other's place, and the wheel turns them around there | Headers; [Wiki](https://satisfactory.wiki.gg/wiki/Walls) (Patches 0.5.0.0 and 0.5.0.8) | High. That both must have the same width and height is a guess | yes |
| Pumps don't replace pumps | Headers: their hologram has no `TryUpgrade` | Medium | yes |
| Pointing a power pole or tower at a power line puts it in the line, which becomes two | Headers `mSnapWire`, `mWireHologramIn`, `mWireHologramOut`; Wiki (Patch 0.6.0.5) | High | yes |
| Its connection is then where a straight line between the ends would run, and it turns along the line | Headers `AlignWithWire` | Low, a guess | yes |
| On a power tower, a line takes the arms first, and the lower connection only within 15 m less | Files `mConnectionDistanceBias = 1500`; Headers | High | yes |
| Wall outlets go into a power line too | Headers `mSnapWire`; Wiki (Patch 0.6.0.6) | High that they do, unknown how | no |

## Placing a blueprint

In `unreal/helper/stamp.ts` and `src/augment/bridge.ts`. Not in the web editor.

| Rule | Source | Certainty | In code |
|---|---|---|---|
| Build modes: Default, Blueprint Snap, Auto Connect, and both together | Files `Holo_Blueprint`, `BuildMode_Blueprint_*` | High. Their order is a guess | yes |
| A blueprint is held by the middle of its box along x and y, on the floor of the designer it was made in, also when its parts start higher or lower. On a foundation that floor lies on top | Saved: pieces of the railroad kit in a saved world, such as the arm of a T junction that reaches from -20 to 10.66 m and is kept by the point at -5 m. For 353 others in saved worlds that is the middle of the designer. In every group by the height of the lowest part most foundations under them end at that floor (`tools/measure-worlds.mjs --feet` and `--boxes`) | High for where they are kept, and for a blueprint on top of a foundation | yes |
| Near the edge of a foundation it goes beside that, unless Ctrl is held | [Patch 0.7.0.5](https://satisfactory.wiki.gg/wiki/Patch_0.7.0.5) | High. Its designer's floor is level with the underside of that foundation, and its box touches the side: tried in the game (1.2.6) with pieces of the railroad kit, which then fit without a nudge, also downhill ones with parts under that floor. That near is 1 m is a guess | yes |
| Blueprint Snap goes by the box around another blueprint, not by its parts | Headers `mSnappedProxy`, `mLocalBounds`; [Wiki](https://satisfactory.wiki.gg/wiki/Blueprint): they snap by the centre of their parts | High | yes, for blueprints placed since the file was opened |
| That box goes from the floor of the designer to the top of the highest clearance box. Its middle is the one between the farthest parts, and half its length goes up to the next metre from about 0.3 m on. Both are whole metres | Saved `mLocalBounds`. Worked out from the parts, it is right for 21 of 22 kinds of blueprint along both axes; one is 1 m wider in the game. That limit lies between 0.255 (half of 40.51 m gives 20) and 0.332 (half of 30.66 m gives 16) | Medium | yes |
| Auto Connect joins the open ends of belts, pipes and tracks. Ends that touch are joined directly, others get a new line in Curve mode | Headers `FGBlueprintOpenConnectionManager`, files `mBridgeHologramBuildModeOverride`; [Patch 1.1.0.0](https://satisfactory.wiki.gg/wiki/Patch_1.1.0.0) | High. Hypertubes are likely, because pipes and hypertubes share a class there | yes |
| Each end takes the one that is best in line with it, not the nearest, and none takes one that is taken | [Patch 1.1.0.2](https://satisfactory.wiki.gg/wiki/Patch_1.1.0.2); headers, lowest score wins | High. How the game measures it is a guess: here it is how far each lies aside of where the other points, and of equal ones the nearest | yes |
| Each place falls to the end that is best for it, and each end takes the best of those it got. If no line fits there, the end stays open and doesn't go on to the next best place | Headers `FGBlueprintOpenConnectionManager.h`: `UpdateAutomaticConnections` keeps one target for each end, and turns its line off when that is invalid | High. Which places are in the choice at all is unknown (`GeneratePotentialConnections`), so the game could leave out an impossible one and join another. Here such an end stays open, which promises less | yes |
| After a click has locked what is joined, the ends that are left choose again among the free places, and the next click locks those | The same header: locked targets are claimed, `CanSnapConnectionStates` | High | yes |
| A new line has the paint of what it goes on from | [Patch 1.1.0.4](https://satisfactory.wiki.gg/wiki/Patch_1.1.0.4) | Medium: which of the two ends it copies is a guess | yes |
| How far it looks | [Patch 1.1.0.2](https://satisfactory.wiki.gg/wiki/Patch_1.1.0.2): 16 m, two foundations; tried in the game (1.2.6) with a test blueprint | High for belts, pipes and tracks, straight from end to end. Moved nearer by 1 m at a time, with ends in line, all three first joined when 16 m were left. A guess for hypertubes, and for ends that aren't in line. Longer lines in saved worlds that looked as if Auto Connect had made them came about in some other way. As a track is at least 12 m long, a gap between tracks has to be 12 to 16 m, or none | yes |
| Only the belts, lifts, pipes, hypertubes and tracks of the blueprint in hand look for a connection. Its splitters, mergers, junctions and machines wait for one | None. The wiki names belts, pipes and tracks, and says nothing about the rest | Guess | yes |
| The first click locks the connections, and the next one builds | Headers `DoMultiStepPlacement`, `AttemptConnectionStateSnap` | High | yes |
| A locked connection stays where no line can go, and the blueprint can't be built there | Headers `IsBridgeHologramInvalid` | High | yes |
| A track that would be shorter than 12 m still counts as connected, and the whole blueprint can't be built there | In the game (1.2.6): a test blueprint was locked in place before anything joined, then nudged until 8 m were left between the tracks. All of it was red, with "Railroad Track is too short!". Tracks have a rule of their own for what counts as impossible (headers, `FGBlueprintOpenRailroadConnectionManager`) | High for ends in line. Tracks that bend too tightly or climb too steeply are left out here, as belts and pipes are, which is a guess | yes |
| Tracks that part at the new joint get a switch control | Files `mAutomaticConnectionSwitchControlRecipe` | High | yes |
| Without Auto Connect, ends that touch stay apart | [Patch 1.1.0.0](https://satisfactory.wiki.gg/wiki/Patch_1.1.0.0) brought the joining | Medium | yes |
| A new line is of the same kind as the one it goes on from. From a lift, it is a belt of its mark | None | Guess | yes |

## Lines through floor holes

In `src/editor/holes.ts`. About 1,800 floor holes in Worlds agree on these.

| Rule | Source | Certainty | In code |
|---|---|---|---|
| A line through a floor is two, one from each side, that end in the hole and are joined to each other | Worlds | High | yes |
| The hole names the end above it in `mTopSnappedConnection` and the end below it in `mBottomSnappedConnection`. It has no connection of its own | Worlds | High | yes |
| The line names its holes in `mSnappedPassthroughs`: first the one at its origin, then the one at its other end, and an empty name for an end without one | Worlds | High | yes |
| A lift ends in the middle of the floor, whichever side it is on | Worlds | High | yes |
| A pipe ends 25 cm inside the face it comes out of | Worlds in floors of 1 m and 2 m | High there, medium in a floor of 4 m | yes |
| A lift is square to its hole | Worlds | High | yes, the wheel turns it 90° at a time before and after the first click |
| From a hole, a lift's height goes in whole metres from the floor's face: at least 1 m up or 2 m down | Worlds. These are the lowest seen | High on the steps, medium on the lowest | yes |
| Where a hole already has a line on one side, a new one on the other side joins it, and nothing else can | Worlds | High | yes |
| Lifts of older saves can have `mIsReversed`. Items then go in at the end away from the origin | Worlds | High | read, never written |
| Hypertubes through a floor | No hole in the saves has one | Unknown | no |

## To check in the game

Only the game can settle these. All can be done in one Mk.1 Blueprint Designer, except number 4.

1. Point at the middle of a foundation that has others on all four sides, holding another foundation. Does it stack on top?
2. Build the shortest belt and the shortest pipe you can. How long are they?
3. Lock a part with H and nudge it with the arrow keys until it stops. How many metres did it go?
4. In the open world, build a belt that climbs as steeply as allowed. How far up and how far along does it go?
5. Slide a Constructor against the designer's edge until it turns red. Is the last good spot flush with the edge?
6. Do the same with a wall and a Power Pole. How far over the edge can they go?
7. Build a belt with the tightest turn the game accepts in Curve mode, then save the blueprint. The file will show the radius.
8. Try to place a Blueprint Designer inside another one.
9. Try a stackable pole and a corner wall across the designer's edge. Are they refused?
10. Build a belt that bends out over the edge between two ends inside. Is it refused?
11. Build a Smelter on a foundation turned by 45°. Does it turn with it?
12. Point a beam at the floor. Does it stand up? Then start one from the side of another beam. In what steps does it slide along?
13. Put a Beam Support on the side of a small frame pillar. Does its base sit on the pillar, or face away from it?
14. Point a medium sign at the side of a Constructor that has no sign. Does it jump to the front, or to the side pointed at?
15. Put a ladder against a wall. At what heights can it start? After the first click, look down: does the first piece stay, with the others below it?
16. Put a signal at the end of a track. Which way does it face when you point at the left side?
17. Put a floor hole through a ramp, and a pipe through a hole in a 4 m foundation, then save the blueprint. The file will show the thickness and height of each.
18. Build a hypertube that goes through a floor hole, above and below it, then save the blueprint. The file will show how the hole and the line are tied together.
19. Start a power line on bare ground. Is it refused? Then point a power pole at the middle of a power line. Where does the pole stand, and which way does it face?
    Hold Ctrl and point a 4 m window at a 1 m wall. Does it take its place?
20. Draw a pipe to the underside of a foundation. Does it hang from a wall support, and how far down?
21. Build a belt and a pipe in Straight mode: one to an end 5 m ahead and 4 m aside facing the same way, one facing sideways, one 1 m aside, and one to an end turned by 45°. Then save the blueprint. The file will show where they turn, and what happens when a corner doesn't fit.
22. Build a pipe in Noodle and one in Horizontal to Vertical mode, to an end 6 m ahead and 4 m up, and save the blueprint.
23. Build a pipe in Auto 2D between two ends of different heights. Is it refused?
24. Hold Ctrl while drawing a track from another one, and point aside. Where does it end?
25. Build a Personnel Elevator 9 m high and one 13 m high. What does each cost? Turn the wheel after the first click: does the whole elevator turn, or only the upper stop? Can it go through a machine? Then save the blueprint. The file will show if its cabin is in it.
26. Lay a sign flat on the floor with Ctrl, stand another on its pole, and save the blueprint. The file will show how deep the flat one sits.
27. Hold a Refinery, and look at the arrows and the round plates at its pipe connections. How far out are they?
28. Hold a conveyor lift and point at the floor, without clicking. How high is it? Then click once without moving the mouse. Does it change?

Saving the results of 2, 6 and 7 as one blueprint and sharing its two files is enough for those, because the exact numbers are in the file.
