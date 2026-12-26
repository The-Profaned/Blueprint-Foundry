#pragma once

#include "CoreMinimal.h"

class FDesignerScreens;

/**
 * Plays the steps in the file named by -ScreensCheck=<file>, one on each line, and ends the program
 * with 0 if all of them worked. Pictures go beside the file. Does nothing without that option.
 *
 *   wait <seconds>
 *   key [ctrl+|alt+|shift+]<Unreal key name>   down <key>   up <key>
 *                               a button of a controller is a key too, such as Gamepad_LeftShoulder
 *   type <text>
 *   stick <left or right> <x> <y>   puts a stick of the controller there, from -1 to 1, up and right positive
 *   steer <tag>                 pushes the left stick until the cursor is on a widget
 *   unplug                      the controller has lost its connection
 *   hover <tag>   click <tag>   rightclick <tag>   wheel <tag> <notches>
 *   pull <tag>   release        begins to drag it, to where the next hover goes, and lets go of it
 *   see <tag>   gone <tag>      waits for a widget to show or go, and fails after 20 seconds
 *   message <text>              waits until the last message has this in it
 *   parts <number>              waits until the open blueprint has this many parts
 *   ghosts <number>             waits until this many holograms are on screen
 *   take <class path>           takes a part in hand, as a click in the build menu does
 *   look <x y z> <x y z>        flies the player's eyes to a place, looking at another. In cm
 *   hands <pattern>             waits until this fits what the player has in hand, with * for anything:
 *                               name | build mode | new or started | valid, warning or blocked | holograms | why
 *   shot <name>
 *   tidy [tag]                  fails if two texts are drawn over each other or one leaves the screen, on all or part of it
 *
 * A tag is what a widget was given with .Tag(). A name that ends in * takes the first that begins so.
 */
void RunScreensCheck(FDesignerScreens& Screens, float DeltaSeconds);
