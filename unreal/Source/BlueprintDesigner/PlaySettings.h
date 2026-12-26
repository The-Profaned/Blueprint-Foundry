#pragma once

#include "CoreMinimal.h"
#include "Framework/Commands/InputChord.h"
#include "InputCoreTypes.h"

/**
 * Not on any keyboard. Usually each of these is on a combination, such as Ctrl+Z for undoing. FPlayKeys presses them for
 * whatever the person has chosen, and the rest of the code reads them like any other key.
 */
namespace Shortcuts
{
extern const FKey NextRow, RowBefore, Fly, Copy, Paste, SelectAll, Duplicate, Undo, Redo, Save;
}

/** How the person looks around, moves and sees previews. The defaults and limits are the game's own. */
struct FPlaySettings
{
	static constexpr double LeastMouse = 1, MostMouse = 10, LeastView = 20, MostView = 120, MostRumble = 10, LeastStick = 0.1, MostStick = 10, LeastSize = 0.2, MostSize = 10;
	static FPlaySettings& Get();
	/** Keeps them for the next start. */
	void Save();
	/** A check has the usual settings and leaves the person's own alone, unless it has a file for them, after -GameUserSettingsINI=. */
	static bool AreKept();
	/** A key and what is held with it, such as "Ctrl+X", as the file with settings has it. */
	static FString ToWords(const FInputChord& Chord);
	static FInputChord ToChord(const FString& Words);
	/** How much faster the view turns than at the usual sensitivity, which Config/DefaultInput.ini has. */
	float MouseSpeed() const;
	/** How much faster a stick turns than usual, sideways and up. Below 0 is the other way around. */
	FVector2D LookSpeed() const;
	/** How much of the usual speed a stick walks with, sideways and ahead. */
	FVector2D MoveSpeed() const;
	/** How large the HUD or a tip is, of the usual size. */
	static float Scale(double Slider);
	/** How far a stick goes before anything happens, of 1. */
	static double Quiet(double Slider);

	/** As on the game's slider. */
	double Mouse = 4;
	/** In degrees. */
	double FieldOfView = 90;
	bool bInvertLook = false;
	/** Otherwise the key turns it on and off. */
	bool bHoldToSprint = true, bHoldToCrouch = true;
	/** The game's option "Clearance Visibility": boxes around a hologram and the buildings near it. */
	bool bShowClearance = true;
	/** "One-Click Build": letting go of the click is the second click, for parts with a height or an angle to set. */
	bool bOneClickBuild = false;
	/** "Automatic Clearance Separation": a part moves out of the space of others. */
	bool bClearanceSeparation = false;
	/** "Hologram Rotation Mode": 0 always starts the same way, 1 turns to the player when it is taken in hand, 2 keeps turning with them. */
	int32 HologramFacing = 0;
	/** Its "Relative Rotation to Player", in degrees: 0 or 90. */
	int32 HologramOffset = 0;
	/** "Hotbar Swapping Scroll Direction": Alt with the wheel up goes to the next row, or else to the one before. */
	bool bHotbarUpIsNext = true;
	/** What the middle click takes along with a part. */
	bool bSampleSettings = true, bSampleColors = true;
	/** The colors of previews, from the game's own hologram settings, MPC_Hologram. */
	FLinearColor Fits = FLinearColor(0, 0.653f, 1), Overlaps = FLinearColor(1, 0.753f, 0), Blocked = FLinearColor(1, 0.161f, 0.161f), Dismantle = FLinearColor(1, 0.183f, 0);
	/** The keys that the person chose, by the usual ones. Only what differs. Screens/PlayKeys.h has what they do. */
	TMap<FKey, FInputChord> Keys;
	/** The same for the buttons of a controller, by the names in Screens/PadActions.cpp. */
	TMap<FName, FKey> Buttons;
	/** Of all sounds, from 0 to 100. */
	double Volume = 100;
	/** Whether the controller shakes, and how strongly. */
	bool bRumble = true;
	double RumbleStrength = MostRumble;
	/** The sticks of a controller, as on the game's sliders. */
	double LookX = 5, LookY = 5, MoveX = MostStick, MoveY = MostStick, LookQuiet = 2, MoveQuiet = 2;
	bool bInvertLookX = false, bInvertLookY = false, bInvertMoveX = false, bInvertMoveY = false;
	/** "Hold To Snap Building", for a controller. Otherwise the button turns lining up on and off. */
	bool bHoldToSnap = true;
	/** "Remember Snapping Toggle": it stays on after the part is put away. */
	bool bRememberSnapping = false;
	/** "South Paw": the right stick walks and the left one looks. In menus and wheels they stay as they are. */
	bool bSouthPaw = false;
	/** "Select - Cancel Swap": in menus B is for choosing and A for going back. */
	bool bSwapSelect = false;
	/** "Auto Release Sprint": a sprint that was turned on ends when the player stops. */
	bool bEndSprint = false;
	/** "Controller Type": buttons are called as on a DualSense, or else as on an Xbox controller. */
	bool bPlayStation = false;
	/** "KBM Switch on Controller Disconnection": the help names keys again. */
	bool bLeavesPad = true;
	/** "Controlled X Axis Rotation": a pipe support tilts with Ctrl, and gets its height without. Otherwise the other way around. */
	bool bTiltWithControl = true;
	/** "HUD Scaling" and "Tooltip Scaling", as on the game's sliders. */
	double HudSize = 4.5, TipSize = 4.5;
	/** "Compass and Hotbar Background Opacity", from 0 to 10. */
	double Backdrop = 0;
	/** "High Contrast Build/Dismantle Mode", "Small Build/Dismantle Mode Cost Size" and "Text in Radial Menus". */
	bool bHighContrast = false, bSmallCost = false, bNamesInWheels = false;

private:
	/** Tells `Do` the name and place of each. */
	template <typename DoType> void Each(DoType&& Do);
};
