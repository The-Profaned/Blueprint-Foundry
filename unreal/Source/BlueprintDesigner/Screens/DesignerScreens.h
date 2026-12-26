#pragma once

#include "BuildHands.h"
#include "CoreMinimal.h"
#include "MenuSounds.h"
#include "MovingDoors.h"
#include "Rumble.h"
#include "ScreenData.h"
#include "ScreenStyle.h"

class ADesignerPawn;
class FPlayKeys;
class SBuildMenu;
class SDeviceScreen;
class SElevatorScreen;
class SKitScreen;
class SMachineScreen;
class SOpenScreen;
class SQuickSearch;
class SSetupScreen;
class SSignScreen;
class SSplitterScreen;
class SWidget;

/** The screens about the blueprint, about one of its parts, and about the program, and the quick search. The build menu is not one of them: UBuildHands opens that. */
enum class EScreen : uint8 { None, Open, Setup, Machine, Sign, Splitter, Elevator, Device, Options, Search, Kit };

/**
 * Everything drawn over the room: the HUD, the menus and the blueprint screens. This holds what they
 * show, decides which is up, and gives the keys and the mouse to it and back to the player.
 */
class FDesignerScreens : public TSharedFromThis<FDesignerScreens>
{
public:
	explicit FDesignerScreens(ADesignerPawn& InPawn);
	~FDesignerScreens();

	/** Puts the widgets on screen and asks the helper for what they show. */
	void Start();
	void Tick();

	ADesignerPawn& GetPawn() const { return *Pawn; }
	UBuildHands& Hands() const;
	const FHandsState& State() const { return Hands().Get(); }

	/** Opens a screen in place of the one that is up. None goes back to the room. */
	void Show(EScreen Next);
	/** For a field that has the keyboard as soon as its screen opens: the key that opened it may still be down, and isn't typed. */
	static FReply SkipHeldKey(const FGeometry& Geometry, const FCharacterEvent& Event);
	EScreen Shown() const { return Screen; }
	bool IsMenuOpen() const { return State().Mode == EHands::Menu; }
	/** What the build menu is about to put in the hotbar: the tile under the mouse, or the one it shows. */
	FHandItem InMenu() const;
	/** False while the program starts and ends. */
	bool HasPlayer() const;
	/** Whether the mouse moves a cursor over a menu, a screen or a panel. The wheel of similar parts is not one of them. */
	bool HasCursor() const;
	/** The whole picture, in pixels of the desktop. */
	const FGeometry& Room() const;

	/** Does something that closes the open blueprint, but asks first when that would lose changes. */
	void Replace(TFunction<void()> Do);
	/** The same from any screen. The question about changes is on the Open screen. */
	void ReplaceFromHere(TFunction<void()> Do);
	/** Whether the program may close now. Otherwise it closes by itself once the person has decided about the changes. */
	bool MayClose();
	void Quit();
	/** Files that were dropped on the window. */
	void Drop(const TArray<FString>& Files);
	/** Waits while the person saves, and is dropped when they leave the settings without saving. */
	TFunction<void()> AfterSave;

	/** Ask for these again. The matching event below tells when the answer is there. */
	void AskAbout();
	void AskWorlds();
	/** Copies the settings of the part that was looked at last, or puts what was copied on it. Without anything to paste, the helper says why. */
	void CopySettings();
	void PasteSettings();

	FScreenCatalog Catalog;
	FScreenAbout About;
	FScreenWorlds Worlds;
	/** What the player looks at, or has open. Empty when that has nothing to set. */
	FScreenMachine Machine;
	/** The player looks at the designer's own computer, which opens the settings of the blueprint. */
	bool bAtComputer = false;
	/** In a hypertube, before a junction or branch where E takes another way. */
	bool bAtBranch = false;
	/** The player looks at a button of an elevator, which E presses. */
	TOptional<FElevatorButton> Button;
	/** Whether Machine has every change so far. */
	bool IsMachineKnown() const;
	FSimpleMulticastDelegate OnCatalog, OnAbout, OnWorlds;
	/** The key T hides what is in hand and the list of keys, to see more of the room. */
	bool bHelpHidden = false;
	/** The material that the wheel of similar parts shows, and the ones beside it. Empty when there are none. */
	FString WheelMaterial, MaterialBefore, MaterialAfter;

	const TSharedRef<FPictures> Pictures = MakeShared<FPictures>();
	const TSharedRef<FPlayKeys> PlayKeys;
	FRumble Rumble;
	FMenuSounds Sounds;

	/** Shows what a hotbar slot or a tile stands for: a part's picture, a swatch's two colours, or a part in that material. */
	TSharedRef<SWidget> Picture(const TAttribute<FHandItem>& Item, float Size) const;
	bool HasPicture(const FHandItem& Item) const;
	FText NameOf(const FHandItem& Item) const;
	/** The parts, or the swatches and materials, with every typed word in their name. Names that start with the text come first. */
	TArray<FHandItem> Search(const FString& Typed, bool bPaints = false) const;
	/** The keys of the ten hotbar slots. */
	static const TArray<FKey>& NumberKeys();
	/** The hotbar slot of a number key, or INDEX_NONE. */
	static int32 SlotOf(const FKey& Key);

private:
	void Hear(const FJsonObject& Reply);
	/** Keeps Machine up to date, and opens its screen with E. */
	void LookAtMachine();
	/** Gives Machine to the screen that is about it. */
	void FillMachine();
	/** Gives the mouse and keyboard to `Widget`, or back to the player for null. */
	void Focus(const TSharedPtr<SWidget>& Widget);
	/** The wheel of similar parts needs the mouse, but the keys and clicks stay with the player. */
	void ShowWheel(bool bShow);

	/** What waits until it is known whether there are changes, and how many answers there are until then. */
	TFunction<void()> Waiting;
	int32 AnswersUntilKnown = 0;

	/** Until the categories of the game are read. */
	FTimerHandle AskAgain;

	/** The part that Machine is about, and whether the helper is still to be asked about it. */
	FString LookedAt;
	bool bAskMachine = false;
	/** E was pressed, and the screen opens once Machine is up to date. */
	bool bOpenMachine = false;

	/** How loud the sounds were set last. */
	double Volume = -1;

	/** A part to show for each material, by the material's id. */
	TMap<FString, FString> MaterialParts;

	TWeakObjectPtr<ADesignerPawn> Pawn;
	FDelegateHandle Listening;
	EScreen Screen = EScreen::None;
	TSharedPtr<SWidget> Root, OptionsScreen;
	TSharedPtr<SBuildMenu> Menu;
	TSharedPtr<SOpenScreen> OpenScreen;
	TSharedPtr<SSetupScreen> SetupScreen;
	TSharedPtr<SMachineScreen> MachineScreen;
	TSharedPtr<SSignScreen> SignScreen;
	TSharedPtr<SSplitterScreen> SplitterScreen;
	TSharedPtr<SElevatorScreen> ElevatorScreen;
	TSharedPtr<SDeviceScreen> DeviceScreen;
	TSharedPtr<SQuickSearch> SearchScreen;
	TSharedPtr<SKitScreen> KitScreen;
	/** What has the keyboard now. Null while the player has it. */
	TWeakPtr<SWidget> Focused;
	bool bWheel = false;
	/** In the last frame. The Esc that ends selecting is not for the screens. */
	bool bWasSelecting = false;
};
