#include "PadActions.h"

#include "PlaySettings.h"

namespace
{
const TCHAR* const ForMoving = TEXT("Moving");
const TCHAR* const ForBuilding = TEXT("Building");
const TCHAR* const ForDismantling = TEXT("Dismantling");
const TCHAR* const ForPainting = TEXT("Customizing");
const TCHAR* const ForSelecting = TEXT("Selecting");
const TCHAR* const ForSettings = TEXT("Settings of parts");
const TCHAR* const ForBlueprint = TEXT("Blueprint");

// The game's own times, in seconds: shorter is a tap, longer brings the hotbar, crouches, or locks the hologram.
constexpr float TapTime = 0.3f, CrouchTime = 0.15f, LockTime = 0.5f;
}

TConstArrayView<FPadAction> PadActions::All()
{
	using enum EPadRoom;
	using enum EPadPress;
	static const FPadAction Each[] = {
		{"Jump", EKeys::Gamepad_FaceButton_Bottom, ForMoving, TEXT("Jump, twice to fly, and up while flying"), Always, AtOnce, EKeys::SpaceBar},
		{"Sprint", EKeys::Gamepad_LeftThumbstick, ForMoving, TEXT("Sprint"), Always, AtOnce, EKeys::LeftShift},
		{"Crouch", EKeys::Gamepad_FaceButton_Right, ForMoving, TEXT("Crouch, slide while sprinting, and down while flying (hold)"), Always, Hold, EKeys::C, CrouchTime},
		{"Help", EKeys::Gamepad_Special_Left, ForMoving, TEXT("Hide or show the help"), Always, Tap, EKeys::T, LockTime},

		{"Menu", EKeys::Gamepad_LeftShoulder, ForBuilding, TEXT("Build menu"), Always, Tap, EKeys::Q, TapTime},
		{"Hotbar", EKeys::Gamepad_LeftShoulder, ForBuilding, TEXT("The hotbar as a ring (hold)"), Always, Hold, FKey(), TapTime},
		{"SampleFirst", EKeys::Gamepad_FaceButton_Left, ForBuilding, TEXT("With the right trigger and empty hands: take the same part"), Looking, AtOnce, EKeys::MiddleMouseButton, 0, true},
		{"Sample", EKeys::Gamepad_FaceButton_Left, ForBuilding, TEXT("Take the same part"), Placing | Dismantling | Painting, AtOnce, EKeys::MiddleMouseButton},
		{"Place", EKeys::Gamepad_RightTrigger, ForBuilding, TEXT("Place"), Placing, Tap, EKeys::LeftMouseButton, LockTime},
		{"Lock", EKeys::Gamepad_RightTrigger, ForBuilding, TEXT("Lock or unlock the hologram (hold)"), Placing, Hold, EKeys::H, LockTime},
		{"TurnRight", EKeys::Gamepad_DPad_Right, ForBuilding, TEXT("Turn the part right"), Building, AtOnce, EKeys::MouseScrollUp},
		{"TurnLeft", EKeys::Gamepad_DPad_Left, ForBuilding, TEXT("Turn the part left"), Building, AtOnce, EKeys::MouseScrollDown},
		{"Similar", EKeys::Gamepad_DPad_Up, ForBuilding, TEXT("A similar part or the next material, hold for the wheel"), Building | Painting, AtOnce, EKeys::E},
		{"Mode", EKeys::Gamepad_DPad_Down, ForBuilding, TEXT("Build mode, hold for the list"), Building, AtOnce, EKeys::R},
		{"LineUp", EKeys::Gamepad_RightShoulder, ForBuilding, TEXT("Line up with other parts"), Building, AtOnce, EKeys::LeftControl},
		{"Height", EKeys::Gamepad_RightShoulder, ForBuilding, TEXT("Nudge up and down instead (hold)"), Locked, AtOnce, FKey()},
		{"Half", EKeys::Gamepad_RightThumbstick, ForBuilding, TEXT("Nudge half a meter (hold)"), Locked, AtOnce, EKeys::LeftControl},
		{"Back", EKeys::Gamepad_FaceButton_Right, ForBuilding, TEXT("Put it away"), Placing, Tap, EKeys::Escape, TapTime},

		{"Dismantling", EKeys::Gamepad_LeftTrigger, ForDismantling, TEXT("Start dismantling, or stop"), Always, AtOnce, EKeys::F},
		{"Dismantle", EKeys::Gamepad_RightTrigger, ForDismantling, TEXT("Dismantle (hold)"), Dismantling, AtOnce, EKeys::LeftMouseButton},
		{"Several", EKeys::Gamepad_RightShoulder, ForDismantling, TEXT("Mark several (hold)"), Dismantling, AtOnce, EKeys::LeftControl},
		{"DismantleMode", EKeys::Gamepad_DPad_Down, ForDismantling, TEXT("Dismantle mode"), Dismantling, AtOnce, EKeys::R},
		{"DismantleOnly", EKeys::Gamepad_DPad_Right, ForDismantling, TEXT("Only one kind of part"), Dismantling, AtOnce, EKeys::G},
		{"DismantleBack", EKeys::Gamepad_FaceButton_Right, ForDismantling, TEXT("Stop"), Dismantling, Tap, EKeys::Escape, TapTime},

		{"Paint", EKeys::Gamepad_RightTrigger, ForPainting, TEXT("Apply, hold for more parts"), Painting, AtOnce, EKeys::LeftMouseButton},
		{"PaintOnly", EKeys::Gamepad_DPad_Right, ForPainting, TEXT("Only one kind of part"), Painting, AtOnce, EKeys::G},
		{"PaintBack", EKeys::Gamepad_FaceButton_Right, ForPainting, TEXT("Back to the customizer"), Painting, Tap, EKeys::Escape, TapTime},

		// The game has nothing to select, undo or save with a button, so those here are our own choice, on ones that it has for the
		// inventory, the map and pings, or for nothing.
		{"Selecting", EKeys::Gamepad_DPad_Down, ForSelecting, TEXT("Select parts, or stop"), Looking | Selecting, AtOnce, EKeys::V},
		{"Select", EKeys::Gamepad_RightTrigger, ForSelecting, TEXT("Select a part"), Selecting, AtOnce, EKeys::LeftMouseButton},
		{"SelectMore", EKeys::Gamepad_RightShoulder, ForSelecting, TEXT("Add to the selected parts, or take away (hold)"), Selecting, AtOnce, EKeys::LeftControl},
		{"SelectAll", EKeys::Gamepad_DPad_Up, ForSelecting, TEXT("Select every part"), Selecting, AtOnce, Shortcuts::SelectAll},
		{"SelectKind", EKeys::Gamepad_DPad_Right, ForSelecting, TEXT("Select all of one kind"), Selecting, AtOnce, EKeys::G},
		{"Move", EKeys::Gamepad_FaceButton_Left, ForSelecting, TEXT("Move the selected parts"), Selecting, AtOnce, EKeys::M},
		{"Duplicate", EKeys::Gamepad_DPad_Left, ForSelecting, TEXT("Copy the selected parts"), Selecting, AtOnce, Shortcuts::Duplicate},
		{"Remove", EKeys::Gamepad_RightThumbstick, ForSelecting, TEXT("Remove the selected parts (hold)"), Selecting, Hold, EKeys::Delete, LockTime},
		{"Panel", EKeys::Gamepad_RightThumbstick, ForSelecting, TEXT("Show the cursor for the panel"), Selecting, Tap, EKeys::Tab, LockTime},
		{"SelectBack", EKeys::Gamepad_FaceButton_Right, ForSelecting, TEXT("Select nothing, or stop"), Selecting, Tap, EKeys::Escape, TapTime},

		{"Undo", EKeys::Gamepad_FaceButton_Top, ForBlueprint, TEXT("Undo"), Always, Tap, Shortcuts::Undo, LockTime},
		{"Redo", EKeys::Gamepad_FaceButton_Top, ForBlueprint, TEXT("Redo (hold)"), Always, Hold, Shortcuts::Redo, LockTime},
		{"Save", EKeys::Gamepad_Special_Left, ForBlueprint, TEXT("Save (hold)"), Always, Hold, Shortcuts::Save, LockTime},

		{"Use", EKeys::Gamepad_FaceButton_Left, ForSettings, TEXT("Set up what you look at"), Looking, AtOnce, EKeys::E},
		{"Copy", EKeys::Gamepad_DPad_Left, ForSettings, TEXT("With the right trigger: copy the settings"), Looking, AtOnce, Shortcuts::Copy, 0, true},
		{"Paste", EKeys::Gamepad_DPad_Right, ForSettings, TEXT("With the right trigger: paste the settings"), Looking, AtOnce, Shortcuts::Paste, 0, true},
	};
	return Each;
}

const FPadAction& PadActions::Get(FName Id)
{
	const FPadAction* Found = All().FindByPredicate([Id](const FPadAction& Each) { return Each.Id == Id; });
	check(Found);
	return *Found;
}

FKey PadActions::ButtonOf(const FPadAction& Action)
{
	const FKey* Chosen = FPlaySettings::Get().Buttons.Find(Action.Id);
	return Chosen ? *Chosen : Action.Usual;
}

void PadActions::Choose(const FPadAction& Action, const FKey& Button)
{
	if (Button == Action.Usual) FPlaySettings::Get().Buttons.Remove(Action.Id);
	else FPlaySettings::Get().Buttons.Add(Action.Id, Button);
	FPlaySettings::Get().Save();
}

bool PadActions::MayChoose(const FKey& Button)
{
	return !NameOf(Button).IsEmpty() && Button != EKeys::Gamepad_Special_Right;
}

FText PadActions::NameOf(const FKey& Button)
{
	static const TMap<FKey, FText> Names = {
		{EKeys::Gamepad_FaceButton_Bottom, INVTEXT("A")}, {EKeys::Gamepad_FaceButton_Right, INVTEXT("B")}, {EKeys::Gamepad_FaceButton_Left, INVTEXT("X")}, {EKeys::Gamepad_FaceButton_Top, INVTEXT("Y")},
		{EKeys::Gamepad_LeftShoulder, INVTEXT("LB")}, {EKeys::Gamepad_RightShoulder, INVTEXT("RB")}, {EKeys::Gamepad_LeftTrigger, INVTEXT("LT")}, {EKeys::Gamepad_RightTrigger, INVTEXT("RT")},
		{EKeys::Gamepad_LeftThumbstick, INVTEXT("LS")}, {EKeys::Gamepad_RightThumbstick, INVTEXT("RS")}, {EKeys::Gamepad_Special_Left, INVTEXT("View")}, {EKeys::Gamepad_Special_Right, INVTEXT("Menu")},
		{EKeys::Gamepad_DPad_Up, INVTEXT("D-pad up")}, {EKeys::Gamepad_DPad_Down, INVTEXT("D-pad down")}, {EKeys::Gamepad_DPad_Left, INVTEXT("D-pad left")}, {EKeys::Gamepad_DPad_Right, INVTEXT("D-pad right")}};
	static const TMap<FKey, FText> OnPlayStation = {
		{EKeys::Gamepad_FaceButton_Bottom, INVTEXT("Cross")}, {EKeys::Gamepad_FaceButton_Right, INVTEXT("Circle")}, {EKeys::Gamepad_FaceButton_Left, INVTEXT("Square")}, {EKeys::Gamepad_FaceButton_Top, INVTEXT("Triangle")},
		{EKeys::Gamepad_LeftShoulder, INVTEXT("L1")}, {EKeys::Gamepad_RightShoulder, INVTEXT("R1")}, {EKeys::Gamepad_LeftTrigger, INVTEXT("L2")}, {EKeys::Gamepad_RightTrigger, INVTEXT("R2")},
		{EKeys::Gamepad_LeftThumbstick, INVTEXT("L3")}, {EKeys::Gamepad_RightThumbstick, INVTEXT("R3")}, {EKeys::Gamepad_Special_Left, INVTEXT("Create")}, {EKeys::Gamepad_Special_Right, INVTEXT("Options")}};
	const FText* Name = FPlaySettings::Get().bPlayStation ? OnPlayStation.Find(Button) : nullptr;
	if (!Name) Name = Names.Find(Button);
	return Name ? *Name : FText::GetEmpty();
}

FKey PadActions::Select()
{
	return FPlaySettings::Get().bSwapSelect ? EKeys::Gamepad_FaceButton_Right : EKeys::Gamepad_FaceButton_Bottom;
}

FKey PadActions::Cancel()
{
	return FPlaySettings::Get().bSwapSelect ? EKeys::Gamepad_FaceButton_Bottom : EKeys::Gamepad_FaceButton_Right;
}

TAttribute<FText> PadActions::Say(const FText& Words)
{
	return TAttribute<FText>::CreateLambda([Words]
	{
		return FText::Format(Words, FFormatNamedArguments{{TEXT("Select"), NameOf(Select())}, {TEXT("Cancel"), NameOf(Cancel())}, {TEXT("X"), NameOf(EKeys::Gamepad_FaceButton_Left)}, {TEXT("Y"), NameOf(EKeys::Gamepad_FaceButton_Top)},
			{TEXT("LB"), NameOf(EKeys::Gamepad_LeftShoulder)}, {TEXT("RB"), NameOf(EKeys::Gamepad_RightShoulder)}, {TEXT("LT"), NameOf(EKeys::Gamepad_LeftTrigger)}, {TEXT("RT"), NameOf(EKeys::Gamepad_RightTrigger)},
			{TEXT("RS"), NameOf(EKeys::Gamepad_RightThumbstick)}});
	});
}

bool PadActions::IsHiddenByNudging(const FPadAction& Action)
{
	return EnumHasAnyFlags(Action.When, EPadRoom::Locked) && ButtonOf(Action).ToString().StartsWith(TEXT("Gamepad_DPad"));
}

TArray<const FPadAction*> PadActions::Clashes(const FPadAction& Action)
{
	const FKey Button = ButtonOf(Action);
	TArray<const FPadAction*> Found;
	for (const FPadAction& Each : All())
	{
		const bool bShares = Each.Press != Action.Press && Each.Press != EPadPress::AtOnce && Action.Press != EPadPress::AtOnce;
		if (Each.Id != Action.Id && !bShares && Each.bWithTrigger == Action.bWithTrigger && EnumHasAnyFlags(Each.When, Action.When) && ButtonOf(Each) == Button) Found.Add(&Each);
	}
	return Found;
}
