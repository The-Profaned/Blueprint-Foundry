#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "Engine/HitResult.h"
#include "InputCoreTypes.h"
#include "BuildHands.generated.h"

class ADesignerPawn;
class ULineBatchComponent;
class APlayerController;

UENUM()
enum class EHands : uint8 { Look, Menu, Build, Dismantle, Customize };

UENUM()
enum class EHologram : uint8 { Valid, Warning, Blocked };

/** Something to take in hand or keep in the hotbar: a part's class path, or a swatch or material. */
struct FHandItem
{
	/** A class path, the id of a swatch or material, or the file of a saved blueprint. */
	FString Id;
	bool bSwatch = false;
	/** Only a saved blueprint has these. */
	FString Name, Icon;
	FLinearColor Color = FLinearColor::Black;

	bool IsEmpty() const { return Id.IsEmpty(); }
	bool IsBlueprint() const { return !Name.IsEmpty(); }
	/** Takes the name, icon and color from an answer about a saved blueprint. */
	void Look(const FJsonObject& Json);
};

/** How long R is held before the list of build modes comes up. */
constexpr float ModeHold = 0.18f;

struct FHandCost
{
	/** The item's class path. */
	FString Item;
	int32 Amount = 0;

	bool operator==(const FHandCost&) const = default;
	/** The `cost` of an answer, or another list in it. */
	static TArray<FHandCost> Of(const FJsonObject& Reply, const TCHAR* Field = TEXT("cost"));
};

/** Something the player can take: a part, a swatch or material, or a saved blueprint. */
struct FSimilar
{
	FHandItem Item;
	FString Name;
};

/** What the screens show about building. It follows the helper's last answer. */
struct FHandsState
{
	EHands Mode = EHands::Look;
	/** Which page of the menu is open: "build", "customize" or "blueprints". */
	FString Tab;
	FHandItem InHand;
	FString Name;
	/** What the next click does, for parts that take two. */
	FString Hint;
	bool bLocked = false;
	/** A line, belt or beam has its first end. */
	bool bStarted = false;
	TArray<FString> BuildModes;
	int32 BuildMode = 0;
	/** R is held: show BuildModes as a list. */
	bool bChoosingMode = false;
	/** E is held: show Similar as a wheel, and put what is pointed at in Pick. Letting go takes it. */
	bool bSwitching = false;
	/** What is like the thing in hand, group by group. */
	TArray<TArray<FSimilar>> Similar;
	/** From 0 to 1 while a dismantle click is held. */
	float HoldProgress = 0;
	TSet<FString> Marked;
	/** The class path that dismantling or painting keeps to, or empty. */
	FString OnlyType;
	/** The middle click takes the placed blueprint that is pointed at in hand. */
	bool bTakesBlueprint = false;
	/** How many parts the next click places. 0 when no hologram is shown. */
	int32 Holograms = 0;
	/** How long the belt, pipe or other line in hand is, in cm. 0 before it has its first end. */
	double Length = 0;
	/** Where the first hologram is, for the check: x, y, z and which way it faces. */
	FString Place;
	/** With a power line in hand, about the pole or tower pointed at: how many lines its connector has and takes, and where that is. */
	int32 Lines = 0, MostLines = 0;
	FVector Connector = FVector::ZeroVector;
	/** How many guidelines show, while Ctrl is held. */
	int32 Guides = 0;
	/** How many clearance boxes there are, and how many of them are red. */
	int32 Boxes = 0, RedBoxes = 0;
	EHologram Hologram = EHologram::Valid;
	/** What the next click takes to build, or gives back when dismantling. */
	TArray<FHandCost> Cost;
	/** Why the hologram isn't blue. */
	TArray<FString> Issues;
	/** The row in use, 0 to 9, and what its ten slots hold. */
	int32 Hotbar = 0;
	TArray<FHandItem> Slots;
	/** In the menu of the customizer: the swatch that new parts get, by group. */
	TMap<FString, FString> NewSwatches;
};

/**
 * Building, dismantling and painting with the game's controls. This reads the keys and the pointer, and
 * draws the holograms. What an action does is decided by the helper, in helper/hands.ts.
 */
UCLASS()
class UBuildHands : public UActorComponent
{
	GENERATED_BODY()

public:
	const FHandsState& Get() const { return State; }

	/** Takes what was clicked in a menu. */
	void Choose(const FHandItem& Item);
	void TakePart(const FString& Type) { Choose({Type, false}); }
	/** Opens a page of the menu, as in FHandsState::Tab. Asking for the one that is open closes the menu. */
	void OpenMenu(const FString& Tab);
	/** What right click and Esc do: one step back. */
	void Cancel() { Act(TEXT("cancel")); }
	void UseSlot(int32 Slot);
	/** Keeps an item in the hotbar. Without one it keeps what is in hand. */
	void Assign(int32 Slot, const FHandItem& Item = {});
	/** Another row of the hotbar, this many on. */
	void CycleHotbar(int32 Rows);
	/** Puts the parts in the hotbar's row in this material, such as Concrete Wall. */
	void ChangeHotbar(const FString& Material);
	/** What new parts of a group get from now on. The groups are those of FHandsState::NewSwatches. */
	void SetNewSwatch(const FString& Group, const FString& Swatch);
	/** Empties the hands, for tools of another kind. Alt still changes the hotbar, which can keep the blueprint that those hold. */
	void PutAway(const FHandItem& Blueprint, float DeltaSeconds);
	/** The part under the pointer, if it is near enough to use. */
	FString InReach() const;
	/** The same for a piece of the designer itself, by the box around it. */
	bool IsInReach(const FBox& Box) const;
	/** What the wheel of similar parts points at. */
	FHandItem Pick;

	/** Reads the keys and aims. Called every frame, after the player has moved. */
	void Update(float DeltaSeconds);
	/** Takes the helper's answer to any of the above. */
	void Hear(const FJsonObject& Reply);
	/** Takes the list of similar parts. */
	void HearSimilar(const FJsonObject& Reply);
	/** The same for a saved blueprint in hand: those of its subcategory, and which one is next. */
	void HearBeside(const FJsonObject& Reply);
	/** An answer won't come. Aims again. */
	void Fail() { Waiting = 0; bTakesNext = false; }
	/** Does one step of a script in unreal/checks, and says if it worked. In HandsCheck.cpp. */
	bool Check(const FString& Verb, const FString& Rest, const FString& Folder, FString& Why);

private:
	void Point(const APlayerController& Player);
	void ReadKeys(const APlayerController& Player, float DeltaSeconds);
	void Switch(const APlayerController& Player, float DeltaSeconds);
	void AskSimilar(const FString& Material);
	void Dismantle(const APlayerController& Player, float DeltaSeconds);
	/** Ends a dismantle hold. The next one needs a new press of the button. */
	void StopHold();
	void Act(const TCHAR* Type, TFunctionRef<void(FJsonObject&)> Fill = [](FJsonObject&) {});
	void Send(const TSharedPtr<FJsonObject>& Action);
	ADesignerPawn& Pawn() const;

	/** Draws what the part in hand lines up with. */
	void ShowGuides(const FJsonObject& Reply);

	UPROPERTY()
	TObjectPtr<ULineBatchComponent> Guides;
	FHandsState State;
	/** The menu shows the saved blueprints in place of the page with parts. The helper knows only that one. */
	bool bBlueprints = false;
	/** Where the camera is and looks, and what is there. */
	FVector From = FVector::ZeroVector, Ahead = FVector::ForwardVector;
	TOptional<FVector> Pointed;
	/** The way the surface faces there. */
	FVector Normal = FVector::UpVector;
	FString Aimed;
	/** The dismantle filter leaves the part pointed at alone. */
	bool bSkips = false;
	bool bFine = false;
	/** Answers still to come. Plain aims wait for them, so that the hologram never trails behind a queue. */
	int32 Waiting = 0;
	float Held = 0;
	/** This press of the button has done its work. */
	bool bSpent = false;
	FString Painted;
	float ModeHeld = -1;
	float SwitchHeld = -1;
	/** E was tapped with a saved blueprint in hand, and the helper is asked which one is next. */
	bool bTakesNext = false;
	/** The materials before and after the one that Similar is in. */
	FString MaterialBefore, MaterialAfter;
	float NudgeHeld = 0;
};
