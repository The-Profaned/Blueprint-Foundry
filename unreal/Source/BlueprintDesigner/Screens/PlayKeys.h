#pragma once

#include "BuildHands.h"
#include "CoreMinimal.h"
#include "Framework/Application/AnalogCursor.h"
#include "Framework/Commands/InputChord.h"
#include "InputCoreTypes.h"
#include "PadActions.h"
#include "SPadKeyboard.h"

class FDesignerScreens;
class FModifierKeysState;
struct FInputEvent;

/** Something that a key does, and the key that the rest of the code reads for it. */
struct FKeyAction
{
	/** The large mouse buttons and the wheel are keys too, and so are the Shortcuts of PlaySettings.h. */
	FKey Usual;
	const TCHAR* Group;
	const TCHAR* Does;
	/** Elsewhere its key does what it does alone, so that Ctrl+D walks while a part lines up. Ctrl+V does nothing then, because V would put the part away. */
	EPadRoom When = EPadRoom::Always;
};

/**
 * Lets the person choose other keys, also together with Ctrl, Alt or Shift. Everything else reads the usual key of an
 * action, such as Q for the build menu, so this turns the key that was chosen into the usual one before anything else
 * sees it. In menus the large mouse buttons and the wheel stay what they are.
 *
 * A controller works the same way: its buttons become the keys and clicks that do what the game does with them, by
 * PadActions.h. In menus its left stick moves the mouse.
 */
class FPlayKeys : public FAnalogCursor
{
public:
	explicit FPlayKeys(FDesignerScreens& InScreens);

	static TConstArrayView<FKeyAction> Actions();
	/** The key that the person has for an action, and what is held with it. */
	static FInputChord KeyFor(const FKey& Usual);
	static bool IsUsual(const FKey& Usual);
	/** Whether the number keys still take from the hotbar. */
	static bool AreSlotsUsual();
	static bool IsAnyChanged();
	/** Words with the name of that key in place of {0}. */
	static FText Say(const FKey& Usual, const FText& Words = INVTEXT("{0}"));
	/** Words with Ctrl, Alt or Shift in place of {0}. When something else has the left one, only the right one is left for shortcuts. */
	static FText Modifier(const FKey& Left, const FText& Words);
	/** The same, for a widget that has to follow the choice. The usual key can have words of its own. */
	static TAttribute<FText> Shown(const FKey& Usual, const FText& Words = INVTEXT("{0}"), const FText& IfUsual = FText());
	/** And for a button of the controller, by its name in PadActions.cpp. {1} is the right trigger. */
	static TAttribute<FText> Button(FName Action, const FText& Words = INVTEXT("{0}"));

	/** Waits for the key to use for an action. It takes the next one, also one that something else has. */
	void Ask(const FKey& Usual);
	bool IsAskingFor(const FKey& Usual) const { return Asked.IsValid() && Asked == Usual; }
	/** The key that is changed for it goes to what had this one before. */
	void Choose(const FKey& Usual, const FInputChord& To);
	/** Which way the wheel goes through the rows of the hotbar. */
	static void TurnRows(bool bUpIsNext);
	void ResetKey(const FKey& Usual);
	void ResetAll();
	/** Leaves out what can't have been chosen, after a file with settings was read. */
	static void Mend();
	/** The same for a button of the controller. What had it before keeps it, as in the game, and is named. */
	void AskButton(FName Action);
	bool IsAskingForButton(FName Action) const { return AskedButton == Action; }
	void ChooseButton(FName Action, const FKey& To);
	void ResetButtons();
	/** What came of the last choice, or what to do now. */
	const FText& Said() const { return News; }
	const FText& SaidOfButtons() const { return PadNews; }

	/** The controller was used last, so the help names its buttons. */
	bool IsPad() const { return bPad; }
	/** A button of the controller has turned lining up on, until the next press. */
	bool IsLiningUp() const { return bLinesUp; }

	/** The slots of the hotbar around the middle of the screen. The right stick points at one. */
	struct FRing
	{
		bool bOpen = false;
		int32 Slot = INDEX_NONE;
		/** From the build menu, to put in a slot. Otherwise what is in the slot is taken in hand. */
		FHandItem ToPlace;
		double Since = 0;
	};
	const FRing& Ring() const { return HotbarRing; }

	const FPadKeyboard& Keyboard() const { return OnScreen; }

	/** A controller was connected, or is gone. */
	void Connected(EInputDeviceConnectionState Now, FPlatformUserId User, FInputDeviceId Device);
	/** Forgets the keys that are down. Their release goes to another program. */
	void LetGo();

	virtual void Tick(const float DeltaTime, FSlateApplication& Slate, TSharedRef<ICursor> Cursor) override;
	virtual bool HandleKeyDownEvent(FSlateApplication& Slate, const FKeyEvent& Event) override;
	virtual bool HandleKeyUpEvent(FSlateApplication& Slate, const FKeyEvent& Event) override;
	virtual bool HandleAnalogInputEvent(FSlateApplication& Slate, const FAnalogInputEvent& Event) override;
	virtual bool HandleMouseButtonDownEvent(FSlateApplication& Slate, const FPointerEvent& Event) override;
	virtual bool HandleMouseButtonUpEvent(FSlateApplication& Slate, const FPointerEvent& Event) override;
	virtual bool HandleMouseButtonDoubleClickEvent(FSlateApplication& Slate, const FPointerEvent& Event) override;
	virtual bool HandleMouseWheelOrGestureEvent(FSlateApplication& Slate, const FPointerEvent& Event, const FPointerEvent* Gesture) override;
	virtual const TCHAR* GetDebugName() const override { return TEXT("PlayKeys"); }

protected:
	virtual FVector2D CalculateTickedCursorPosition(const float DeltaTime, FSlateApplication& Slate, TSharedPtr<FSlateUser> User) override;

private:
	/** Both say whether the event stops here. */
	bool Press(FSlateApplication& Slate, const FKey& Key, const FInputEvent& Event);
	bool Release(FSlateApplication& Slate, const FKey& Key, const FInputEvent& Event);
	/** Also for the wheel and the large mouse buttons, which the room reads as keys. */
	void Send(FSlateApplication& Slate, const FKey& Key, const FModifierKeysState& With, bool bDown, bool bRepeat = false);
	/** The cursor is on screen, so the mouse has to stay a mouse. */
	bool IsInMenu() const;
	/** What a key does now, with what is held along with it. Null for nothing. The one that needs the most of that wins. */
	const FKeyAction* ActionOn(const FKey& Key, const FInputEvent& Event) const;

	void PadDown(FSlateApplication& Slate, const FKey& Button, bool bRepeat);
	void PadUp(FSlateApplication& Slate, const FKey& Button, const FKeyEvent& Event);
	/** What a button is taken for: in menus the person can have A and B changed. It goes up as what it went down as. */
	FKey Swapped(const FKey& Button, bool bGoesDown);
	/** The stick for walking. The other one is for looking. */
	static EAnalogStick Walks();
	static EAnalogStick Looks();
	EPadRoom PadRoom() const;
	/** What a button does in the room for any press, or for one kind. Null for nothing. */
	const FPadAction* ActionOn(const FKey& Button, TOptional<EPadPress> Press = {}) const;
	/** What the person can't change: walking, nudging, and the menu button. */
	FKey FixedKey(const FKey& Button) const;
	void Wheel(FSlateApplication& Slate, int32 Notches);
	void OpenRing(const FHandItem& ToPlace);
	/** Takes the slot that the stick points at, or puts the part there. */
	void PickFromRing(FSlateApplication& Slate);
	void PointInRing(FSlateApplication& Slate);
	void Turn(FSlateApplication& Slate, float DeltaTime);
	/** Down and up again, which the player sees in the next frame. */
	void Tap(FSlateApplication& Slate, const FKey& Key);
	void Click(FSlateApplication& Slate, const FKey& MouseButton, bool bDown);
	/** How far a stick goes before anything happens. */
	double Quiet(EAnalogStick Which) const;
	/** Where a stick is, from 0 to 1. Down is positive, as on the screen. */
	FVector2D Stick(EAnalogStick Which) const;
	/** Holds Ctrl for as long as lining up is turned on and there is something to line up. */
	void LineUp(FSlateApplication& Slate);
	/** The next click ends what was begun, and may be held for that. */
	bool IsBegun() const;
	/** The list of build modes is up, and the right stick goes through it. */
	bool IsChoosingMode() const;
	bool IsAsking();
	void Answer(const FInputChord& To);
	void StopAsking();

	/** Owns this, so it outlives it. */
	FDesignerScreens* Screens;
	/** What each key that is down was sent as. No key at all for one that does nothing. */
	TMap<FKey, FKey> Sent;
	/** The controller's buttons that are down, and since when. */
	TMap<FKey, double> Held;
	/** Those of them that are taken for the other one. */
	TSet<FKey> Changed;
	/** Those that hold a mouse button where the cursor is. */
	TMap<FKey, FKey> Clicks;
	FRing HotbarRing;
	FPadKeyboard OnScreen;
	/** The button that holds it open, and when the stick last pointed at a slot. */
	FKey RingButton;
	double PointedAt = 0;
	/** The events come from here, so they are right already. */
	bool bSending = false;
	bool bPad = false;
	/** Turned on, and whether Ctrl is down for it. */
	bool bLinesUp = false, bHoldsControl = false;
	/** The action that waits for its key, and the one that waited until the mouse was pressed just now, with what was held then. */
	FKey Asked, Clicked;
	FInputChord ClickedWith;
	/** Went down while a key was asked for. It is the answer if it is let go without another key. */
	FKey Alone;
	FName AskedButton;
	FText News = INVTEXT("Click a key to change it, also to one with Ctrl, Alt or Shift. Esc, Enter, the right Ctrl and the right Alt stay as they are, and so does the mouse in menus.");
	FText PadNews = INVTEXT("Click a button to change it. The sticks, the menu button, nudging and the buttons in menus stay as they are. The game has no buttons for undoing, saving and selecting, so those are our own choice.");
};
