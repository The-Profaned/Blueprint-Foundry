#include "PlayKeys.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "Framework/Application/SlateUser.h"
#include "PlaySettings.h"
#include "Widgets/SViewport.h"

namespace
{
const TCHAR* const Moving = TEXT("Moving");
const TCHAR* const Building = TEXT("Building");
const TCHAR* const Hotbar = TEXT("Hotbar");
const TCHAR* const Selecting = TEXT("Selecting");
const TCHAR* const Program = TEXT("Program");

/** In menus a dead zone goes no further, or a controller couldn't make it smaller again. */
constexpr double MostQuietInMenus = 0.4;
/** The game's Widget_RadialMenu forgets the slot this many seconds after the stick is back in the middle. */
constexpr double RingMemory = 0.4;
/**
 * How fast a stick turns: the game's 45 a second at its usual sensitivity, 5 on a slider that goes from 0.1 to 4. In
 * steps of the mouse, of which Config/DefaultInput.ini makes 0.067333 each, and Unreal's InputYawScale 2.5 times that.
 */
constexpr double TurnSpeed = 45 * 2.03 / (0.067333 * 2.5);

FText NameOf(const FKey& Key)
{
	if (Key == EKeys::SpaceBar) return INVTEXT("Space");
	if (Key == EKeys::LeftMouseButton) return INVTEXT("Left click");
	if (Key == EKeys::RightMouseButton) return INVTEXT("Right click");
	if (Key == EKeys::MiddleMouseButton) return INVTEXT("Middle click");
	if (Key == EKeys::MouseScrollUp) return INVTEXT("Wheel up");
	if (Key == EKeys::MouseScrollDown) return INVTEXT("Wheel down");
	if (Key == EKeys::ThumbMouseButton) return INVTEXT("Mouse 4");
	if (Key == EKeys::ThumbMouseButton2) return INVTEXT("Mouse 5");
	return Key.GetDisplayName();
}

/** Such as "Ctrl + X". */
FText NameOf(const FInputChord& Chord)
{
	FText Name = NameOf(Chord.Key);
	const auto With = [&Name](bool bHeld, const FKey& Left) { if (bHeld) Name = FText::Format(INVTEXT("{0} + {1}"), FPlayKeys::Modifier(Left, INVTEXT("{0}")), Name); };
	With(Chord.bShift, EKeys::LeftShift);
	With(Chord.bAlt, EKeys::LeftAlt);
	With(Chord.bCtrl, EKeys::LeftControl);
	return Name;
}

bool IsWheel(const FKey& Key)
{
	return Key == EKeys::MouseScrollUp || Key == EKeys::MouseScrollDown;
}

bool IsLargeButton(const FKey& Key)
{
	return Key == EKeys::LeftMouseButton || Key == EKeys::RightMouseButton || Key == EKeys::MiddleMouseButton;
}

bool IsRow(const FKey& Usual)
{
	return Usual == Shortcuts::NextRow || Usual == Shortcuts::RowBefore;
}

/** The key of an action that has no other one. Which way the wheel goes through the rows is a setting of its own. */
FInputChord AtFirst(const FKey& Usual)
{
	if (IsRow(Usual)) return FInputChord(EModifierKey::Alt, (Usual == Shortcuts::NextRow) == FPlaySettings::Get().bHotbarUpIsNext ? EKeys::MouseScrollUp : EKeys::MouseScrollDown);
	static const TMap<FKey, FKey> WithControl = {{Shortcuts::Fly, EKeys::F}, {Shortcuts::Copy, EKeys::C}, {Shortcuts::Paste, EKeys::V}, {Shortcuts::SelectAll, EKeys::A}, {Shortcuts::Duplicate, EKeys::D},
		{Shortcuts::Undo, EKeys::Z}, {Shortcuts::Redo, EKeys::Y}, {Shortcuts::Save, EKeys::S}};
	const FKey* const Key = WithControl.Find(Usual);
	return Key ? FInputChord(EModifierKey::Control, *Key) : FInputChord(Usual);
}

bool MayChoose(const FKey& Usual, const FInputChord& To)
{
	static const TSet<FKey> Kept = {EKeys::Escape, EKeys::Enter, EKeys::RightControl, EKeys::RightAlt, EKeys::LeftCommand, EKeys::RightCommand};
	// Alt+F4 closes the window, and Alt with the key of a slot fills it.
	return To.Key.IsValid() && !To.Key.IsGamepadKey() && !Kept.Contains(To.Key) && AtFirst(To.Key).Key == To.Key && !(To.bAlt && (To.Key == EKeys::F4 || FDesignerScreens::NumberKeys().Contains(Usual)));
}

bool IsTyping(const FSlateApplication& Slate)
{
	const TSharedPtr<SWidget> Focused = Slate.GetKeyboardFocusedWidget();
	return Focused && (Focused->GetType() == "SEditableText" || Focused->GetType() == "SMultiLineEditableText");
}

/** On the left, a key that does something else now is no Ctrl, Alt or Shift any more. */
bool IsTaken(const FKey& Left)
{
	return FPlaySettings::Get().Keys.FindKey(Left) != nullptr;
}

bool HasControl(const FInputEvent& Event)
{
	return Event.IsRightControlDown() || (Event.IsLeftControlDown() && !IsTaken(EKeys::LeftControl));
}

bool HasAlt(const FInputEvent& Event)
{
	return Event.IsRightAltDown() || (Event.IsLeftAltDown() && !IsTaken(EKeys::LeftAlt));
}

bool HasShift(const FInputEvent& Event)
{
	return Event.IsRightShiftDown() || (Event.IsLeftShiftDown() && !IsTaken(EKeys::LeftShift));
}

FInputChord ToChord(const FKey& Key, const FInputEvent& Event)
{
	return FInputChord(Key, HasShift(Event), HasControl(Event), HasAlt(Event), false);
}

/** What is held for something else than the key itself. */
FModifierKeysState Without(const FInputChord& Chord, const FModifierKeysState& Held)
{
	return FModifierKeysState(Held.IsLeftShiftDown() && !Chord.bShift, Held.IsRightShiftDown() && !Chord.bShift, Held.IsLeftControlDown() && !Chord.bCtrl, Held.IsRightControlDown() && !Chord.bCtrl,
		Held.IsLeftAltDown() && !Chord.bAlt, Held.IsRightAltDown() && !Chord.bAlt, Held.IsLeftCommandDown(), Held.IsRightCommandDown(), Held.AreCapsLocked());
}
}

FPlayKeys::FPlayKeys(FDesignerScreens& InScreens) : Screens(&InScreens)
{
	SetMode(AnalogCursorMode::Direct);
	Mend();
}

TConstArrayView<FKeyAction> FPlayKeys::Actions()
{
	static const FKeyAction All[] = {
		{EKeys::W, Moving, TEXT("Walk forward")},
		{EKeys::S, Moving, TEXT("Walk back")},
		{EKeys::A, Moving, TEXT("Walk left")},
		{EKeys::D, Moving, TEXT("Walk right")},
		{EKeys::SpaceBar, Moving, TEXT("Jump, twice to fly, and up while flying. Search in the build menu")},
		{EKeys::C, Moving, TEXT("Crouch, slide while sprinting, and down while flying")},
		{Shortcuts::Fly, Moving, TEXT("Fly, or stop flying")},
		{EKeys::B, Moving, TEXT("Flashlight")},
		{EKeys::LeftShift, Moving, TEXT("Sprint. With a click while selecting: all parts in between")},

		{EKeys::V, Selecting, TEXT("Select parts, or stop")},
		{EKeys::Tab, Selecting, TEXT("Show the mouse for the panel")},
		{Shortcuts::SelectAll, Selecting, TEXT("Select every part"), EPadRoom::Selecting},
		{EKeys::M, Selecting, TEXT("Move the selected parts")},
		{Shortcuts::Duplicate, Selecting, TEXT("Copy the selected parts"), EPadRoom::Selecting},
		{EKeys::Home, Selecting, TEXT("Look at the selected parts")},
		{EKeys::Delete, Selecting, TEXT("Remove the selected parts")},

		{EKeys::O, Program, TEXT("Blueprints")},
		{EKeys::K, Program, TEXT("Rail or road kit from the open blueprint")},
		{Shortcuts::Save, Program, TEXT("Save")},
		{Shortcuts::Undo, Program, TEXT("Undo. With Shift: redo")},
		{Shortcuts::Redo, Program, TEXT("Redo")},
		{EKeys::T, Program, TEXT("Hide or show the help")},

		{EKeys::One, Hotbar, TEXT("Slot 1")},
		{EKeys::Two, Hotbar, TEXT("Slot 2")},
		{EKeys::Three, Hotbar, TEXT("Slot 3")},
		{EKeys::Four, Hotbar, TEXT("Slot 4")},
		{EKeys::Five, Hotbar, TEXT("Slot 5")},
		{EKeys::Six, Hotbar, TEXT("Slot 6")},
		{EKeys::Seven, Hotbar, TEXT("Slot 7")},
		{EKeys::Eight, Hotbar, TEXT("Slot 8")},
		{EKeys::Nine, Hotbar, TEXT("Slot 9")},
		{EKeys::Zero, Hotbar, TEXT("Slot 10")},
		{Shortcuts::NextRow, Hotbar, TEXT("Next row")},
		{Shortcuts::RowBefore, Hotbar, TEXT("Row before")},

		{EKeys::LeftMouseButton, Building, TEXT("Place, dismantle, paint or select")},
		{EKeys::RightMouseButton, Building, TEXT("Put away what is in hand")},
		{EKeys::MiddleMouseButton, Building, TEXT("Take the same part")},
		{EKeys::MouseScrollUp, Building, TEXT("Turn right, or up in a list")},
		{EKeys::MouseScrollDown, Building, TEXT("Turn left, or down in a list")},
		{EKeys::LeftControl, Building, TEXT("Line up with other parts, mark several, and nudge half a meter (hold)")},
		{EKeys::Q, Building, TEXT("Build menu")},
		{EKeys::X, Building, TEXT("Customizer")},
		{EKeys::F, Building, TEXT("Dismantle, or stop")},
		{EKeys::N, Building, TEXT("Quick search")},
		{EKeys::R, Building, TEXT("Build mode, hold for the list")},
		{EKeys::E, Building, TEXT("Set up what you look at. With a part in hand: a similar one")},
		{Shortcuts::Copy, Building, TEXT("Copy the settings of what you look at")},
		{Shortcuts::Paste, Building, TEXT("Paste them")},
		{EKeys::H, Building, TEXT("Lock the hologram in place")},
		{EKeys::G, Building, TEXT("Only one kind of part, to dismantle, paint or select")},
		{EKeys::Up, Building, TEXT("Nudge forward")},
		{EKeys::Down, Building, TEXT("Nudge back")},
		{EKeys::Left, Building, TEXT("Nudge left")},
		{EKeys::Right, Building, TEXT("Nudge right")},
		{EKeys::PageUp, Building, TEXT("Nudge up")},
		{EKeys::PageDown, Building, TEXT("Nudge down")},
	};
	return All;
}

FInputChord FPlayKeys::KeyFor(const FKey& Usual)
{
	const FInputChord* Chosen = FPlaySettings::Get().Keys.Find(Usual);
	return Chosen ? *Chosen : AtFirst(Usual);
}

bool FPlayKeys::IsUsual(const FKey& Usual)
{
	return !FPlaySettings::Get().Keys.Contains(Usual);
}

bool FPlayKeys::AreSlotsUsual()
{
	return !FDesignerScreens::NumberKeys().ContainsByPredicate([](const FKey& Key) { return !IsUsual(Key); });
}

bool FPlayKeys::IsAnyChanged()
{
	return !FPlaySettings::Get().Keys.IsEmpty();
}

FText FPlayKeys::Say(const FKey& Usual, const FText& Words)
{
	return FText::Format(Words, NameOf(KeyFor(Usual)));
}

FText FPlayKeys::Modifier(const FKey& Left, const FText& Words)
{
	const FText Name = Left == EKeys::LeftAlt ? INVTEXT("Alt") : Left == EKeys::LeftShift ? INVTEXT("Shift") : INVTEXT("Ctrl");
	return FText::Format(Words, IsTaken(Left) ? FText::Format(INVTEXT("Right {0}"), Name) : Name);
}

TAttribute<FText> FPlayKeys::Shown(const FKey& Usual, const FText& Words, const FText& IfUsual)
{
	return TAttribute<FText>::CreateLambda([Usual, Words, IfUsual] { return !IfUsual.IsEmpty() && IsUsual(Usual) && !(IsRow(Usual) && IsTaken(EKeys::LeftAlt)) ? IfUsual : Say(Usual, Words); });
}

TAttribute<FText> FPlayKeys::Button(FName Action, const FText& Words)
{
	return TAttribute<FText>::CreateLambda([&Its = PadActions::Get(Action), Words] { return FText::Format(Words, PadActions::NameOf(PadActions::ButtonOf(Its)), PadActions::NameOf(EKeys::Gamepad_RightTrigger)); });
}

// Choosing ------------------------------------------------------------------------------------

void FPlayKeys::Ask(const FKey& Usual)
{
	StopAsking();
	Asked = Usual;
	// A second click on it is a choice too.
	if (Usual == Clicked) return Answer(ClickedWith);
	News = INVTEXT("Press a key or a button of the mouse, or turn the wheel. Hold Ctrl, Alt or Shift first for both together. For the left button, click here again. Esc leaves it as it is.");
}

void FPlayKeys::AskButton(FName Action)
{
	StopAsking();
	AskedButton = Action;
	PadNews = INVTEXT("Press a button of the controller. Esc, or its menu button, leaves it as it is.");
}

void FPlayKeys::StopAsking()
{
	Asked = Alone = FKey();
	AskedButton = NAME_None;
}

bool FPlayKeys::IsAsking()
{
	// Files that are dropped on the window lead to another screen.
	if (Screens->Shown() != EScreen::Options) StopAsking();
	return Asked.IsValid() || !AskedButton.IsNone();
}

void FPlayKeys::Answer(const FInputChord& To)
{
	const bool bButton = !AskedButton.IsNone();
	if (To.Key == EKeys::Escape)
	{
		StopAsking();
		(bButton ? PadNews : News) = INVTEXT("Nothing changed.");
	}
	else if (bButton)
	{
		if (PadActions::MayChoose(To.Key)) ChooseButton(FName(AskedButton), To.Key);
	}
	else if (!MayChoose(Asked, To)) News = To.Key.IsValid() ? FText::Format(INVTEXT("{0} can't be used for this. Press another key, or Esc."), NameOf(To)) : INVTEXT("That key can't be used. Press another one, or Esc.");
	else
	{
		Choose(FKey(Asked), To);
		// It is still down, and means something else from now on.
		if (!IsWheel(To.Key) && !To.Key.IsModifierKey()) Sent.Add(To.Key, FKey());
	}
}

static void SetKey(const FKey& Which, const FInputChord& To)
{
	FPlaySettings::Get().Keys.Remove(Which);
	if (To != FPlayKeys::KeyFor(Which)) FPlaySettings::Get().Keys.Add(Which, To);
}

void FPlayKeys::Choose(const FKey& Usual, const FInputChord& To)
{
	const FInputChord Before = KeyFor(Usual);
	const FKeyAction* Other = Actions().FindByPredicate([&](const FKeyAction& Each) { return Each.Usual != Usual && KeyFor(Each.Usual) == To; });
	if (Other && !MayChoose(Other->Usual, Before))
	{
		StopAsking();
		News = FText::Format(INVTEXT("{0} is the key for \u201C{1}\u201D, which can't have {2} instead. Give that one another key first."), NameOf(To), FText::FromString(Other->Does), NameOf(Before));
		return;
	}
	SetKey(Usual, To);
	if (Other) SetKey(Other->Usual, Before);
	FPlaySettings::Get().Save();
	StopAsking();
	News = Other ? FText::Format(INVTEXT("{0} was the key for \u201C{1}\u201D. That one has {2} now."), NameOf(To), FText::FromString(Other->Does), NameOf(Before)) : INVTEXT("Changed.");
	const FKey* const Slot = FDesignerScreens::NumberKeys().FindByPredicate([&](const FKey& Each)
	{
		const FInputChord Fills(EModifierKey::Alt, KeyFor(Each).Key);
		return (Fills.Key == To.Key || Fills.Key == Before.Key) && Actions().ContainsByPredicate([&Fills](const FKeyAction& Its) { return KeyFor(Its.Usual) == Fills; });
	});
	if (Slot) News = FText::Format(INVTEXT("{0} So Alt with {1} doesn't fill the slot of that key any more."), News, NameOf(KeyFor(*Slot).Key));
}

void FPlayKeys::ChooseButton(FName Action, const FKey& To)
{
	const FPadAction& Its = PadActions::Get(Action);
	PadActions::Choose(Its, To);
	StopAsking();
	const TArray<const FPadAction*> Others = PadActions::Clashes(Its);
	PadNews = Others.IsEmpty() ? INVTEXT("Changed.") : FText::Format(INVTEXT("{0} is also the button for \u201C{1}\u201D, and does only one of them. Give the other one another button."), PadActions::NameOf(To), FText::FromString(Others[0]->Does));
	if (PadActions::IsHiddenByNudging(Its)) PadNews = FText::Format(INVTEXT("{0} While a hologram is locked, {1} nudges it, and does nothing else."), PadNews, PadActions::NameOf(To));
}

void FPlayKeys::TurnRows(bool bUpIsNext)
{
	const TPair<FKey, FInputChord> Before[] = {{Shortcuts::NextRow, KeyFor(Shortcuts::NextRow)}, {Shortcuts::RowBefore, KeyFor(Shortcuts::RowBefore)}};
	FPlaySettings::Get().bHotbarUpIsNext = bUpIsNext;
	// Also when they changed places before.
	for (const auto& [Row, Was] : Before)
		if (Was == FInputChord(EModifierKey::Alt, Was.Key) && IsWheel(Was.Key)) FPlaySettings::Get().Keys.Remove(Row);
	// What the person has put on the other way of the wheel changes places with the row that goes there now.
	for (const auto& [Row, Was] : Before)
		if (const FKeyAction* const Other = Actions().FindByPredicate([&Row](const FKeyAction& Each) { return Each.Usual != Row && KeyFor(Each.Usual) == KeyFor(Row); })) SetKey(Other->Usual, Was);
	FPlaySettings::Get().Save();
}

void FPlayKeys::ResetKey(const FKey& Usual)
{
	Choose(Usual, AtFirst(Usual));
}

void FPlayKeys::ResetAll()
{
	FPlaySettings::Get().Keys.Reset();
	FPlaySettings::Get().Save();
	StopAsking();
	News = INVTEXT("Every key is as it was at first.");
}

void FPlayKeys::Mend()
{
	TMap<FKey, FInputChord>& Keys = FPlaySettings::Get().Keys;
	// Until update 17 these two were always with Alt, and the file didn't say so.
	for (const auto& [Old, Now] : TMap<FKey, FKey>{{FKey(TEXT("HotbarRowNext")), Shortcuts::NextRow}, {FKey(TEXT("HotbarRowBefore")), Shortcuts::RowBefore}})
		if (FInputChord Chosen; Keys.RemoveAndCopyValue(Old, Chosen)) Keys.Add(Now, FInputChord(EModifierKey::Alt, Chosen.Key));
	for (auto It = Keys.CreateIterator(); It; ++It)
		if (!MayChoose(It.Key(), It.Value()) || !Actions().ContainsByPredicate([&It](const FKeyAction& Each) { return Each.Usual == It.Key(); })) It.RemoveCurrent();
	TMap<FName, FKey>& Buttons = FPlaySettings::Get().Buttons;
	for (auto It = Buttons.CreateIterator(); It; ++It)
		if (!PadActions::MayChoose(It.Value()) || !PadActions::All().ContainsByPredicate([&It](const FPadAction& Each) { return Each.Id == It.Key(); })) It.RemoveCurrent();
	// One key for two things does only one of them, so one gets its usual key back. That may be taken too.
	for (bool bAgain = true; bAgain;)
	{
		bAgain = false;
		TMap<FInputChord, FKey> Taken;
		for (const FKeyAction& Each : Actions())
		{
			const FInputChord Key = KeyFor(Each.Usual);
			if (const FKey* const Other = Taken.Find(Key))
			{
				// At least one of them was chosen, because no two are the same at first.
				bAgain = Keys.Remove(Each.Usual) > 0 || Keys.Remove(*Other) > 0;
				break;
			}
			Taken.Add(Key, Each.Usual);
		}
	}
}

void FPlayKeys::ResetButtons()
{
	FPlaySettings::Get().Buttons.Reset();
	FPlaySettings::Get().Save();
	StopAsking();
	PadNews = INVTEXT("Every button is as it was at first.");
}

// Keys and the mouse --------------------------------------------------------------------------

void FPlayKeys::LetGo()
{
	Sent.Reset();
	Held.Reset();
	Changed.Reset();
	Clicks.Reset();
	HotbarRing = {};
	bHoldsControl = false;
	ClearAnalogValues();
}

bool FPlayKeys::IsInMenu() const
{
	return !Screens->HasPlayer() || Screens->HasCursor();
}

bool FPlayKeys::HandleKeyDownEvent(FSlateApplication& Slate, const FKeyEvent& Event)
{
	if (bSending) return false;
	if (Event.GetKey().IsGamepadKey())
	{
		bPad = true;
		// Unreal's CommonInput plugin has just taken the real cursor away, because a controller is used.
		Slate.UsePlatformCursorForCursorUser(true);
		PadDown(Slate, Swapped(Event.GetKey(), !Event.IsRepeat()), Event.IsRepeat());
		return true;
	}
	bPad = false;
	HotbarRing = {};
	if (IsAsking())
	{
		if (Event.IsRepeat()) return true;
		// It may be held for another one.
		Alone = Event.GetKey().IsModifierKey() ? Event.GetKey() : FKey();
		if (!Alone.IsValid()) Answer(ToChord(Event.GetKey(), Event));
		return true;
	}
	return Press(Slate, Event.GetKey(), Event);
}

bool FPlayKeys::HandleKeyUpEvent(FSlateApplication& Slate, const FKeyEvent& Event)
{
	if (bSending) return false;
	if (IsAsking() && Event.GetKey() == Alone)
	{
		Answer(Event.GetKey());
		return true;
	}
	if (!Event.GetKey().IsGamepadKey()) return Release(Slate, Event.GetKey(), Event);
	PadUp(Slate, Swapped(Event.GetKey(), false), Event);
	Changed.Remove(Event.GetKey());
	return true;
}

bool FPlayKeys::HandleMouseButtonDownEvent(FSlateApplication& Slate, const FPointerEvent& Event)
{
	if (Event.GetEffectingButton() == EKeys::LeftMouseButton) Screens->Sounds.Down();
	if (bSending) return false;
	bPad = false;
	HotbarRing = {};
	const FKey Button = Event.GetEffectingButton();
	Clicked = FKey();
	if (IsAsking())
	{
		const bool bLeft = Button == EKeys::LeftMouseButton;
		// On the key that is asked for it is the answer. Somewhere else it is about something else.
		if (bLeft)
		{
			Clicked = Asked;
			ClickedWith = ToChord(Button, Event);
		}
		Answer(bLeft ? FInputChord(EKeys::Escape) : ToChord(Button, Event));
		return !bLeft;
	}
	// The click that comes back from another window is for the viewport, which takes the mouse again and does nothing else.
	const UGameViewportClient* const Client = Screens->GetPawn().GetWorld()->GetGameViewport();
	if (!IsInMenu() && Client->GetMouseCaptureMode() == EMouseCaptureMode::CapturePermanently && !Client->Viewport->HasMouseCapture()) return false;
	return !(IsLargeButton(Button) && IsInMenu()) && Press(Slate, Button, Event);
}

bool FPlayKeys::HandleMouseButtonDoubleClickEvent(FSlateApplication& Slate, const FPointerEvent& Event)
{
	// Who clicks twice to change a key doesn't mean the mouse.
	return !bSending && IsAsking() ? true : HandleMouseButtonDownEvent(Slate, Event);
}

bool FPlayKeys::HandleMouseButtonUpEvent(FSlateApplication& Slate, const FPointerEvent& Event)
{
	if (Event.GetEffectingButton() == EKeys::LeftMouseButton) Screens->Sounds.Up();
	if (!bSending) Release(Slate, Event.GetEffectingButton(), Event);
	// Slate gives the mouse back to other windows only when this goes on.
	return false;
}

bool FPlayKeys::HandleMouseWheelOrGestureEvent(FSlateApplication& Slate, const FPointerEvent& Event, const FPointerEvent* Gesture)
{
	if (bSending || Event.GetWheelDelta() == 0) return false;
	bPad = false;
	const FKey Key = Event.GetWheelDelta() > 0 ? EKeys::MouseScrollUp : EKeys::MouseScrollDown;
	if (IsAsking())
	{
		Answer(ToChord(Key, Event));
		return true;
	}
	if (IsInMenu())
		if (const FKeyAction* const Its = ActionOn(Key, Event); !Its || !IsRow(Its->Usual)) return false;
	const bool bStops = Press(Slate, Key, Event);
	Release(Slate, Key, Event);
	return bStops;
}

const FKeyAction* FPlayKeys::ActionOn(const FKey& Key, const FInputEvent& Event) const
{
	if (!Screens->HasPlayer()) return nullptr;
	const FInputChord Now = ToChord(Key, Event);
	const EPadRoom Room = PadRoom();
	const FKeyAction* Best = nullptr;
	int32 Most = -1;
	for (const FKeyAction& Each : Actions())
	{
		const FInputChord Its = KeyFor(Each.Usual);
		if (Its.Key != Key || Its.bCtrl > Now.bCtrl || Its.bAlt > Now.bAlt || Its.bShift > Now.bShift || !EnumHasAnyFlags(Each.When, Room)) continue;
		// Alt with the wheel is for the list of build modes while that is up, and for scrolling in most menus.
		if (IsRow(Each.Usual) && (IsChoosingMode() || (IsInMenu() && !Screens->IsMenuOpen()))) continue;
		if (const int32 Count = Its.bCtrl + Its.bAlt + Its.bShift; Count > Most)
		{
			Most = Count;
			Best = &Each;
		}
	}
	return Best;
}

bool FPlayKeys::Press(FSlateApplication& Slate, const FKey& Key, const FInputEvent& Event)
{
	if (!Screens->HasPlayer()) return false;
	const FKeyAction* const Its = ActionOn(Key, Event);
	const FInputChord Chord = Its ? KeyFor(Its->Usual) : FInputChord(Key);
	// AltGr types, and comes as Ctrl with Alt. With one of them it isn't typing to fill a slot, to save, or to turn the wheel.
	const FKey Usual = Its ? Its->Usual : Key;
	const bool bHeld = HasAlt(Event) != HasControl(Event), bTypes = IsTyping(Slate) && !IsWheel(Key)
		&& !(bHeld && (Usual == Shortcuts::Save || (HasAlt(Event) && (IsRow(Usual) || FDesignerScreens::NumberKeys().Contains(Usual)))));
	// A key whose action has another one now does nothing.
	FKey As = Its || !Actions().ContainsByPredicate([&Key](const FKeyAction& Each) { return Each.Usual == Key; }) ? Usual : FKey();
	// As in many programs.
	if (As == Shortcuts::Undo && !Chord.bShift && HasShift(Event)) As = Shortcuts::Redo;
	if (bTypes) As = Key;
	// A key that is held goes on as what it was, also when a text field has the keyboard by now.
	if (const FKey* const Before = Event.IsRepeat() ? Sent.Find(Key) : nullptr) As = *Before;
	Sent.Add(Key, As);
	if (As == Key && (bTypes || Chord == FInputChord(Key))) return false;
	if (IsRow(As))
	{
		if (!Event.IsRepeat()) Screens->Hands().CycleHotbar(As == Shortcuts::NextRow ? 1 : -1);
	}
	else if (As.IsValid()) Send(Slate, As, Without(Chord, Event.GetModifierKeys()), true, Event.IsRepeat());
	return true;
}

bool FPlayKeys::Release(FSlateApplication& Slate, const FKey& Key, const FInputEvent& Event)
{
	FKey As;
	if (!Sent.RemoveAndCopyValue(Key, As) || As == Key) return false;
	if (As.IsValid() && !IsRow(As) && !Sent.FindKey(As)) Send(Slate, As, Event.GetModifierKeys(), false);
	// Unreal presses Shift for the player by itself when the room gets the keyboard back, so that has to end too.
	return !Key.IsModifierKey() || Sent.FindKey(Key);
}

void FPlayKeys::Send(FSlateApplication& Slate, const FKey& Key, const FModifierKeysState& With, bool bDown, bool bRepeat)
{
	if (IsWheel(Key))
	{
		if (bDown) Wheel(Slate, Key == EKeys::MouseScrollUp ? 1 : -1);
		return;
	}
	if (bDown && IsLargeButton(Key) && IsInMenu()) return;
	const TGuardValue<bool> Guard(bSending, true);
	const FKeyEvent Event(Key, With, Slate.GetUserIndexForKeyboard(), bRepeat, 0, 0);
	if (bDown) Slate.ProcessKeyDownEvent(Event);
	else Slate.ProcessKeyUpEvent(Event);
}

void FPlayKeys::Wheel(FSlateApplication& Slate, int32 Notches)
{
	const TGuardValue<bool> Guard(bSending, true);
	const FVector2D At = Slate.GetCursorPos();
	Slate.ProcessMouseWheelOrGestureEvent(FPointerEvent(FSlateApplication::CursorPointerIndex, At, At, Slate.GetPressedMouseButtons(), EKeys::Invalid, Notches, Slate.GetModifierKeys()), nullptr);
}

// The controller ------------------------------------------------------------------------------

bool FPlayKeys::IsBegun() const
{
	return Screens->State().Mode == EHands::Build && Screens->State().bStarted;
}

bool FPlayKeys::IsChoosingMode() const
{
	return Screens->HasPlayer() && (Screens->State().bChoosingMode || Screens->GetPawn().GetTools().IsChoosingMode());
}

double FPlayKeys::Quiet(EAnalogStick Which) const
{
	const FPlaySettings& Play = FPlaySettings::Get();
	const double Its = FPlaySettings::Quiet(Which == Walks() ? Play.MoveQuiet : Play.LookQuiet);
	return IsInMenu() ? FMath::Min(Its, MostQuietInMenus) : Its;
}

EAnalogStick FPlayKeys::Walks()
{
	return FPlaySettings::Get().bSouthPaw ? EAnalogStick::Right : EAnalogStick::Left;
}

EAnalogStick FPlayKeys::Looks()
{
	return FPlaySettings::Get().bSouthPaw ? EAnalogStick::Left : EAnalogStick::Right;
}

FKey FPlayKeys::Swapped(const FKey& Button, bool bGoesDown)
{
	const bool bSelect = Button == EKeys::Gamepad_FaceButton_Bottom;
	if (!bSelect && Button != EKeys::Gamepad_FaceButton_Right) return Button;
	if (bGoesDown && FPlaySettings::Get().bSwapSelect && Screens->HasPlayer() && Screens->HasCursor() && !IsAsking()) Changed.Add(Button);
	else if (bGoesDown) Changed.Remove(Button);
	return !Changed.Contains(Button) ? Button : bSelect ? EKeys::Gamepad_FaceButton_Right : EKeys::Gamepad_FaceButton_Bottom;
}

void FPlayKeys::Connected(EInputDeviceConnectionState Now, FPlatformUserId, FInputDeviceId)
{
	if (Now == EInputDeviceConnectionState::Disconnected && FPlaySettings::Get().bLeavesPad) bPad = false;
}

FVector2D FPlayKeys::Stick(EAnalogStick Which) const
{
	const FVector2D Value = GetAnalogValues(Which);
	const double Least = Quiet(Which);
	return Value.GetSafeNormal() * FMath::Clamp((Value.Size() - Least) / (1 - Least), 0.0, 1.0);
}

void FPlayKeys::LineUp(FSlateApplication& Slate)
{
	const FPlaySettings& Play = FPlaySettings::Get();
	const EPadRoom Room = PadRoom();
	if (Play.bHoldToSnap || (!Play.bRememberSnapping && Room != EPadRoom::Building && Room != EPadRoom::Locked)) bLinesUp = false;
	// For a locked part, Ctrl nudges it half a meter.
	// While another window is in front, the key wouldn't arrive.
	const bool bHold = bLinesUp && bPad && !IsInMenu() && Room == EPadRoom::Building && Slate.IsActive();
	if (bHold == bHoldsControl) return;
	bHoldsControl = bHold;
	Send(Slate, EKeys::LeftControl, Slate.GetModifierKeys(), bHold);
}

EPadRoom FPlayKeys::PadRoom() const
{
	const FHandsState& State = Screens->State();
	const UDesignTools& Tools = Screens->GetPawn().GetTools();
	if (State.bLocked || Tools.IsLocked()) return EPadRoom::Locked;
	if (State.Mode == EHands::Build || Tools.IsCarrying()) return EPadRoom::Building;
	return Tools.IsSelecting() ? EPadRoom::Selecting : State.Mode == EHands::Dismantle ? EPadRoom::Dismantling : State.Mode == EHands::Customize ? EPadRoom::Painting : EPadRoom::Looking;
}

const FPadAction* FPlayKeys::ActionOn(const FKey& Button, TOptional<EPadPress> Press) const
{
	const EPadRoom Room = PadRoom();
	const FPadAction* Best = nullptr;
	int32 Most = -1;
	for (const FPadAction& Each : PadActions::All())
	{
		if ((Press && Each.Press != *Press) || !EnumHasAnyFlags(Each.When, Room) || PadActions::ButtonOf(Each) != Button || (Each.bWithTrigger && !Held.Contains(EKeys::Gamepad_RightTrigger))) continue;
		// What needs the trigger too comes first, and then what the person has put there.
		if (const int32 Rank = Each.bWithTrigger * 2 + (Button != Each.Usual); Rank > Most)
		{
			Most = Rank;
			Best = &Each;
		}
	}
	return Best;
}

FKey FPlayKeys::FixedKey(const FKey& Button) const
{
	if (Button == EKeys::Gamepad_Special_Right) return EKeys::O;
	if (Screens->State().bSwitching) return Button == EKeys::Gamepad_RightTrigger ? EKeys::LeftMouseButton : Button == EKeys::Gamepad_RightThumbstick ? EKeys::RightMouseButton : FKey();
	if (PadRoom() != EPadRoom::Locked) return FKey();
	const bool bHeight = Held.Contains(PadActions::ButtonOf(PadActions::Get("Height")));
	return Button == EKeys::Gamepad_DPad_Up ? (bHeight ? EKeys::PageUp : EKeys::Up) : Button == EKeys::Gamepad_DPad_Down ? (bHeight ? EKeys::PageDown : EKeys::Down)
		: Button == EKeys::Gamepad_DPad_Left ? EKeys::Left : Button == EKeys::Gamepad_DPad_Right ? EKeys::Right : FKey();
}

void FPlayKeys::PadDown(FSlateApplication& Slate, const FKey& Button, bool bRepeat)
{
	if (IsAsking())
	{
		// The sticks come as buttons too, and are only on their way back.
		if (bRepeat || PadActions::NameOf(Button).IsEmpty()) return;
		return Answer(!AskedButton.IsNone() && PadActions::MayChoose(Button) ? Button : EKeys::Escape);
	}
	if (!Screens->HasPlayer() || (bRepeat && Clicks.Contains(Button))) return;
	if (const FKey* const Before = bRepeat ? Sent.Find(Button) : nullptr) return Send(Slate, FKey(*Before), Slate.GetModifierKeys(), true, true);
	if (OnScreen.IsOpen())
	{
		const TGuardValue<bool> Guard(bSending, true);
		return OnScreen.Press(Slate, Button, bRepeat, [&](const FKey& Key) { Tap(Slate, Key); });
	}
	if (!bRepeat) Held.Add(Button, Slate.GetCurrentTime());

	const bool bCursor = Screens->HasCursor(), bUp = Button == EKeys::Gamepad_RightStick_Up, bSideways = Button == EKeys::Gamepad_DPad_Left || Button == EKeys::Gamepad_DPad_Right;
	if (HotbarRing.bOpen)
	{
		if (bSideways) return Screens->Hands().CycleHotbar(Button == EKeys::Gamepad_DPad_Right ? 1 : -1);
		if (bCursor)
		{
			if (bRepeat) return;
			if (Button == EKeys::Gamepad_FaceButton_Bottom) PickFromRing(Slate);
			else if (Button == EKeys::Gamepad_FaceButton_Right || Button == EKeys::Gamepad_FaceButton_Top || Button == EKeys::Gamepad_Special_Right) HotbarRing = {};
			return;
		}
		return;
	}
	if ((bCursor || IsChoosingMode()) && (bUp || Button == EKeys::Gamepad_RightStick_Down)) return Wheel(Slate, bUp ? 1 : -1);

	FKey As;
	if (bCursor)
	{
		if (Button == EKeys::Gamepad_FaceButton_Bottom || Button == EKeys::Gamepad_FaceButton_Left)
		{
			// It is still down from what it did before.
			if (bRepeat) return;
			const FKey MouseButton = Button == EKeys::Gamepad_FaceButton_Bottom ? EKeys::LeftMouseButton : EKeys::RightMouseButton;
			Clicks.Add(Button, MouseButton);
			return Click(Slate, MouseButton, true);
		}
		if (Button == EKeys::Gamepad_FaceButton_Top && Screens->IsMenuOpen())
		{
			if (const FHandItem Item = Screens->InMenu(); !bRepeat && !Item.IsEmpty()) OpenRing(Item);
			return;
		}
		// The cursor of the panel for selected parts goes the way it came.
		if (Button == EKeys::Gamepad_FaceButton_Right || Button == EKeys::Gamepad_Special_Right)
			As = Screens->Shown() == EScreen::None && PadRoom() == EPadRoom::Selecting ? EKeys::Tab : EKeys::Escape;
		else if (Button == PadActions::ButtonOf(PadActions::Get("Menu"))) As = EKeys::Q;
	}
	else if (As = FixedKey(Button); !As.IsValid())
	{
		const FPadAction* const Action = ActionOn(Button);
		if (!Action) return;
		const bool bAlone = Action->Press == EPadPress::Hold && Action->Key == EKeys::C && !ActionOn(Button, EPadPress::Tap);
		// The others wait for how long the button is held.
		if (Action->Press != EPadPress::AtOnce && !bAlone && !(IsBegun() && Action->Id == "Place")) return;
		if (IsWheel(Action->Key))
		{
			Screens->Rumble.Play(ERumble::Rotate);
			return Send(Slate, Action->Key, Slate.GetModifierKeys(), true);
		}
		if (Action->Id == "LineUp" && !FPlaySettings::Get().bHoldToSnap)
		{
			bLinesUp ^= !bRepeat;
			return;
		}
		if (Action->Key == EKeys::MiddleMouseButton) Screens->Rumble.Sampling();
		As = Action->Key;
	}
	if (!As.IsValid() || bRepeat) return;
	Sent.Add(Button, As);
	Send(Slate, As, Slate.GetModifierKeys(), true);
}

void FPlayKeys::PadUp(FSlateApplication& Slate, const FKey& Button, const FKeyEvent& Event)
{
	double Since = 0;
	const bool bWasHeld = Held.RemoveAndCopyValue(Button, Since);
	if (FKey MouseButton; Clicks.RemoveAndCopyValue(Button, MouseButton)) return Click(Slate, MouseButton, false);
	if (HotbarRing.bOpen && Button == RingButton) return PickFromRing(Slate);
	if (Sent.Contains(Button))
	{
		Release(Slate, Button, Event);
		return;
	}
	if (!bWasHeld || IsInMenu() || HotbarRing.bOpen || FixedKey(Button).IsValid()) return;
	const FPadAction* const First = ActionOn(Button);
	const FPadAction* const Short = First && First->Press != EPadPress::AtOnce ? ActionOn(Button, EPadPress::Tap) : nullptr;
	if (Short && Slate.GetCurrentTime() - Since < Short->Seconds) Tap(Slate, Short->Key);
}

void FPlayKeys::OpenRing(const FHandItem& ToPlace)
{
	HotbarRing = {true, INDEX_NONE, ToPlace, FSlateApplication::Get().GetCurrentTime()};
	RingButton = FKey();
}

void FPlayKeys::PointInRing(FSlateApplication& Slate)
{
	const int32 Slots = FDesignerScreens::NumberKeys().Num();
	if (const FVector2D Way = Stick(EAnalogStick::Right); Way.Size() >= 0.5)
	{
		// Clockwise from the top.
		HotbarRing.Slot = (FMath::RoundToInt32(FMath::Atan2(Way.X, -Way.Y) * Slots / UE_DOUBLE_TWO_PI) + Slots) % Slots;
		PointedAt = Slate.GetCurrentTime();
	}
	else if (Slate.GetCurrentTime() - PointedAt >= RingMemory) HotbarRing.Slot = INDEX_NONE;
}

void FPlayKeys::PickFromRing(FSlateApplication& Slate)
{
	const FRing Was = HotbarRing;
	HotbarRing = {};
	if (Was.Slot == INDEX_NONE) return;
	if (Was.ToPlace.IsEmpty()) Tap(Slate, FDesignerScreens::NumberKeys()[Was.Slot]);
	else Screens->Hands().Assign(Was.Slot, Was.ToPlace);
}

void FPlayKeys::Tap(FSlateApplication& Slate, const FKey& Key)
{
	Send(Slate, Key, Slate.GetModifierKeys(), true);
	Send(Slate, Key, Slate.GetModifierKeys(), false);
}

void FPlayKeys::Click(FSlateApplication& Slate, const FKey& MouseButton, bool bDown)
{
	const TGuardValue<bool> Guard(bSending, true);
	const FVector2D At = Slate.GetCursorPos();
	const FPointerEvent Event(FSlateApplication::CursorPointerIndex, At, At, bDown ? TSet<FKey>{MouseButton} : TSet<FKey>(), MouseButton, 0, Slate.GetModifierKeys());
	if (bDown) Slate.ProcessMouseButtonDownEvent(nullptr, Event);
	else
	{
		Slate.ProcessMouseButtonUpEvent(Event);
		if (MouseButton == EKeys::LeftMouseButton) OnScreen.Clicked(Slate.GetCurrentTime());
	}
}

bool FPlayKeys::HandleAnalogInputEvent(FSlateApplication& Slate, const FAnalogInputEvent& Event)
{
	if (bSending || !Event.GetKey().IsGamepadKey()) return false;
	bPad |= FMath::Abs(Event.GetAnalogValue()) > Quiet(Event.GetKey() == EKeys::Gamepad_RightX || Event.GetKey() == EKeys::Gamepad_RightY ? EAnalogStick::Right : EAnalogStick::Left);
	Slate.UsePlatformCursorForCursorUser(true);
	FAnalogCursor::HandleAnalogInputEvent(Slate, Event);
	return true;
}

FVector2D FPlayKeys::CalculateTickedCursorPosition(const float DeltaTime, FSlateApplication& Slate, TSharedPtr<FSlateUser> User)
{
	const FVector2D To = FAnalogCursor::CalculateTickedCursorPosition(DeltaTime, Slate, User);
	const FSlateRect Window = Screens->Room().GetLayoutBoundingRect();
	return FVector2D(FMath::Clamp(To.X, double(Window.Left), Window.Right - 1.0), FMath::Clamp(To.Y, double(Window.Top), Window.Bottom - 1.0));
}

void FPlayKeys::Turn(FSlateApplication& Slate, float DeltaTime)
{
	const FPlaySettings& Play = FPlaySettings::Get();
	const FVector2D Way = Stick(Looks()) * Play.LookSpeed();
	if (Way.IsZero()) return;
	const TGuardValue<bool> Guard(bSending, true);
	// The pawn turns by the mouse, with the settings for that, which aren't about the stick.
	const double Steps = TurnSpeed * DeltaTime / Play.MouseSpeed();
	const auto Move = [&](const FKey& Axis, double By) { Slate.ProcessAnalogInputEvent(FAnalogInputEvent(Axis, Slate.GetModifierKeys(), Slate.GetUserIndexForKeyboard(), false, 0, 0, By)); };
	Move(EKeys::MouseX, Way.X * Steps);
	Move(EKeys::MouseY, (Play.bInvertLook ? Way.Y : -Way.Y) * Steps);
}

void FPlayKeys::Tick(const float DeltaTime, FSlateApplication& Slate, TSharedRef<ICursor> Cursor)
{
	if (!Screens->HasPlayer()) return;
	const bool bCursor = Screens->HasCursor();
	LineUp(Slate);
	// The right one points in wheels and goes through the build modes, also when it is for walking.
	const bool bPoints = Walks() == EAnalogStick::Right && (HotbarRing.bOpen || IsChoosingMode() || Screens->State().bSwitching);
	// The cursor counts down as positive, and the pawn ahead.
	Screens->GetPawn().Stick = bCursor || bPoints ? FVector2D::ZeroVector : Stick(Walks()) * FPlaySettings::Get().MoveSpeed() * FVector2D(1, -1);
	// The menu that it belongs to has closed, or one has opened over it.
	if (HotbarRing.bOpen && bCursor == HotbarRing.ToPlace.IsEmpty()) HotbarRing = {};
	if (HotbarRing.bOpen) PointInRing(Slate);
	OnScreen.Tick(Slate, bPad && bCursor && IsTyping(Slate) ? Slate.GetKeyboardFocusedWidget() : nullptr, Screens->Room().GetLayoutBoundingRect());
	if (bCursor)
	{
		SetDeadZone(Quiet(EAnalogStick::Left));
		if (!HotbarRing.bOpen && !OnScreen.IsOpen() && !Stick(EAnalogStick::Left).IsZero()) FAnalogCursor::Tick(DeltaTime, Slate, Cursor);
		return;
	}
	if (Screens->State().bSwitching)
	{
		// The left thumb holds the wheel open. The parts are around the middle, so the way the stick points is enough.
		const FVector2D Way = Stick(EAnalogStick::Right);
		const TSharedPtr<FSlateUser> User = Slate.GetUser(GetOwnerUserIndex());
		if (Way.Size() < 0.5 || !User) return;
		const FSlateRect Window = Screens->Room().GetLayoutBoundingRect();
		return UpdateCursorPosition(Slate, User.ToSharedRef(), FVector2D(Window.GetCenter()) + Way.GetSafeNormal() * (Window.Bottom - Window.Top) * 0.2);
	}
	// By the room's clock, as walking does.
	if (!IsChoosingMode() && !HotbarRing.bOpen) Turn(Slate, Screens->GetPawn().GetWorld()->GetDeltaSeconds());

	for (const TPair<FKey, double>& Each : Held.Array())
	{
		if (HotbarRing.bOpen || Sent.Contains(Each.Key) || FixedKey(Each.Key).IsValid()) continue;
		const FPadAction* const First = ActionOn(Each.Key);
		const FPadAction* const Long = First && First->Press != EPadPress::AtOnce ? ActionOn(Each.Key, EPadPress::Hold) : nullptr;
		if (!Long || Slate.GetCurrentTime() - Each.Value < Long->Seconds) continue;
		if (Long->Key == EKeys::C)
		{
			Sent.Add(Each.Key, Long->Key);
			Send(Slate, Long->Key, Slate.GetModifierKeys(), true);
			continue;
		}
		// Once for each press.
		Held.Remove(Each.Key);
		if (Long->Key.IsValid()) Tap(Slate, Long->Key);
		else
		{
			OpenRing({});
			RingButton = Each.Key;
		}
	}
}
