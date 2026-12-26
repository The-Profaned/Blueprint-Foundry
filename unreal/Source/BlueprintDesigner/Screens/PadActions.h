#pragma once

#include "CoreMinimal.h"
#include "InputCoreTypes.h"

/** What the player is doing, as far as the buttons of a controller go. It is one of these at a time. */
enum class EPadRoom : uint8
{
	Looking = 1,
	Selecting = 2,
	/** A hologram follows the pointer, also one of a saved blueprint. */
	Building = 4,
	/** It is locked in place, and the cross nudges it. */
	Locked = 8,
	Dismantling = 16,
	Painting = 32,
	Placing = Building | Locked,
	Working = Selecting | Placing | Dismantling | Painting,
	Always = Looking | Working
};
ENUM_CLASS_FLAGS(EPadRoom);

/** How a button is pressed for something. Two things can share a button if one is a tap and the other a longer press. */
enum class EPadPress : uint8 { AtOnce, Tap, Hold };

/** Something that a button of the controller does, and the button that the game has for it. */
struct FPadAction
{
	FName Id;
	FKey Usual;
	const TCHAR* Group;
	const TCHAR* Does;
	EPadRoom When;
	EPadPress Press;
	/** What the rest of the code reads for it. No key for what FPlayKeys does itself. */
	FKey Key;
	/** The longest tap, or how long to hold it, in seconds. */
	float Seconds = 0;
	/** Together with the right trigger. */
	bool bWithTrigger = false;
};

/**
 * What the game lets the person change about a controller, by MC_PlayerGamepadEssentials, MC_Buildgun and the
 * MC_BuildGun* beside them. The sticks, the menu button, nudging and the buttons in menus stay as they are there too.
 */
namespace PadActions
{
	TConstArrayView<FPadAction> All();
	const FPadAction& Get(FName Id);
	/** The button that the person has for it. */
	FKey ButtonOf(const FPadAction& Action);
	void Choose(const FPadAction& Action, const FKey& Button);
	/** Whether something can be put on it. */
	bool MayChoose(const FKey& Button);
	/** As it is called on the kind of controller that the person has chosen. */
	FText NameOf(const FKey& Button);
	/** What chooses in a menu, and what goes back. */
	FKey Select();
	FKey Cancel();
	/** Words with names of buttons in place of {Select}, {Cancel}, {X}, {Y}, {LB}, {RB}, {LT}, {RT} and {RS}. */
	TAttribute<FText> Say(const FText& Words);
	/** The cross nudges a hologram that is locked, whatever else is on it. */
	bool IsHiddenByNudging(const FPadAction& Action);
	/** What else its button does at the same time. The game tells the person about these, and leaves them. */
	TArray<const FPadAction*> Clashes(const FPadAction& Action);
}
