#pragma once

#include "BuildHands.h"
#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "Engine/EngineBaseTypes.h"
#include "Engine/EngineTypes.h"
#include "DesignTools.generated.h"

class APlayerController;
class SWidget;
class UPartView;
class UPrimitiveComponent;
struct FKey;

/** What the tools for whole designs need from whoever shows the blueprint and talks to the helper. */
class IDesignHost
{
public:
	virtual ~IDesignHost() = default;
	virtual void AskHelper(const TCHAR* What, TFunctionRef<void(FJsonObject&)> Fill) = 0;
	/** True while the helper still owes an answer. */
	virtual bool IsHelperBusy() const = 0;
	/** The parts on screen. */
	virtual UPartView& PartsOnScreen() const = 0;
	/** Opens the build menu with the saved blueprints. */
	virtual void OpenBlueprints() = 0;
};

/** A choice between the tiers of one family, such as belts. */
struct FTierChoice
{
	FString Family;
	FString Name;
	int32 Count = 0;
	/** 0 when the parts differ. */
	int32 Mark = 0;
	TArray<int32> Marks;
};

struct FRecipeOption
{
	FString Path;
	FString Name;
};

/** A choice between the recipes of one kind of machine. */
struct FRecipeChoice
{
	FString Machine;
	FString Name;
	int32 Count = 0;
	/** Empty when no recipe is set, or when the machines differ. */
	FString Recipe;
	bool bMixed = false;
	TArray<FRecipeOption> Options;
};

struct FKindCount
{
	FString Type;
	FString Name;
	int32 Count = 0;
};

/** Where the one selected part is, and how long if it is a beam. In cm and degrees. */
struct FExactPlace
{
	/** The part's own origin. */
	FVector At = FVector::ZeroVector;
	/** From -180 to 180. */
	double Heading = 0;
	/** Not set for parts of a fixed size. */
	TOptional<double> Length;
	double MinLength = 0;
	double MaxLength = 0;
};

/** Something that the link check found out: a connection, an end that stays open, or what is wrong with the place. */
struct FLinkLine
{
	/** joined, open, warning or blocked. */
	FString Is;
	FString Text;
	TArray<FString> Parts;
};

/** Something to know about the last change. Blocked parts were left as they were. */
struct FDesignNote
{
	bool bBlocked = false;
	FString Message;
	TArray<FString> Parts;
};

/**
 * Selecting parts and changing them together: moving, turning, copying, tiers, recipes, mirroring
 * and repeating. It keeps the selection and draws it. The helper works out every change.
 * It also carries a saved blueprint that is to be placed, in the same way as a copy of the selection.
 */
UCLASS()
class UDesignTools : public UActorComponent
{
	GENERATED_BODY()

public:
	void Start(IDesignHost& InHost);
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

	/** One of these tools has the mouse and the keys: selecting, carrying what is selected, or placing a saved blueprint. The panel is on screen for the first two. */
	bool IsSelecting() const { return bSelecting || IsHolding(); }
	/** Whichever way, this puts a held blueprint away. */
	void SetSelecting(bool bOn);
	bool IsCarrying() const { return bCarrying; }
	/** A saved blueprint is in hand. */
	bool IsHolding() const { return bCarrying && !Blueprint.IsEmpty(); }
	/** The saved blueprint in hand, or an empty one. */
	const FHandItem& Held() const { return Blueprint; }
	/** What placing it takes, with the lines that connect it. */
	TArray<FHandCost> HeldCost() const;
	/** Its build modes, by the game's names, in the order of R. Empty until the helper has it. */
	const TArray<FString>& HeldModes() const { return BlueprintModes; }
	/** Which of them it is in. */
	int32 HeldMode() const { return Aim.Mode; }
	/** R is held, so that the wheel chooses from HeldModes. */
	bool IsChoosingMode() const { return bChoosingMode; }
	/** How many of its open ends join what stands there, and how many of those the first click has fixed. */
	int32 HeldLines() const { return BlueprintLines; }
	int32 LockedLines() const { return FixedLines; }
	/** 0 until the helper has it. */
	int32 HeldParts() const { return BlueprintParts; }
	/** What is carried stays where it is while the player looks around. */
	bool IsLocked() const { return bCarrying && bLocked; }
	/** What is wrong with the place it would go to, or empty. */
	const FString& Problem() const { return CarryProblem; }
	/** The problem keeps it from being put down there. */
	bool IsBlocked() const { return bCarrying && !CarryProblem.IsEmpty() && !bCanDrop; }

	/**
	 * Call every frame, before the host reads its own keys. V starts selecting. True while the clicks,
	 * the wheel and the keys for parts are taken, so that the host leaves them alone.
	 */
	bool Update(APlayerController& Player);
	/** Call with every answer of the helper, after the host has shown what changed. True if nobody else needs it. */
	bool Hear(const FJsonObject& Reply);

	FString Title() const;
	/** Not for a blueprint in hand. The HUD lists the keys for that as it does for a part. */
	FString Hint() const;

	/** For the check. DesignToolsCheck.cpp says what it does. */
	bool PlayThrough(float DeltaSeconds, TFunctionRef<void(const FKey&, EInputEvent)> Key, TFunctionRef<void(const TCHAR*)> Picture);
	/** How many seconds ago the check last got a step further. */
	float SinceLastStep() const { return CheckTime; }

	// For the panel. An empty selection stands for the whole design.

	int32 NumSelected() const { return Selected.Num(); }
	const TArray<FKindCount>& Kinds() const { return KindList; }
	const TArray<FTierChoice>& Tiers() const { return TierList; }
	const TArray<FRecipeChoice>& Recipes() const { return RecipeList; }
	/** What the last change did, or why it did nothing. */
	const FString& Report() const { return ReportText; }
	const TArray<FDesignNote>& Notes() const { return NoteList; }
	/** The last mirroring stopped at parts that can't be mirrored, and the others could go ahead. */
	bool CanMirrorTheRest() const { return bCanMirrorRest; }
	/** The spacing the helper suggests for repeating, in cm. 0 until it has answered. */
	double SuggestedSpacing() const { return Spacing; }
	/** Set once the helper has answered for the only selected part. Never set for a power line, which follows what it joins. */
	const TOptional<FExactPlace>& Exact() const { return ExactPlace; }
	/** What the last link check found, or empty. The second blueprint stands there as a hologram for as long. */
	const FString& LinkReport() const { return LinkText; }
	const TArray<FLinkLine>& LinkLines() const { return LinkList; }
	/** Whether this is the open area. The link check is for all that stands there then. */
	bool IsOpenArea() const { return bOpenArea; }
	/** The saved blueprints that it can be done with: the path and the name of each. */
	const TArray<TPair<FString, FString>>& SavedBlueprints() const { return SavedList; }
	/** Any of the above changed. */
	FSimpleMulticastDelegate OnChanged;

	void Select(const TArray<FString>& Ids);
	void SelectAll();
	void ClearSelection() { Select({}); }
	/** Selects just this part and brings it into view. False if there is no such part. Close any menu first. */
	bool ShowPart(const FString& Id);
	/** Flies the player to where all selected parts can be seen, and looks at them. Hides what is in front if there is no such place. */
	void BringIntoView();
	/** The edges of the only part that was brought into view, in the world. Empty for several parts, or once something else is selected. */
	const TArray<TPair<FVector, FVector>>& Outline() const { return OutlineEdges; }
	/** How many seconds ago that was. */
	double SinceBrought() const;
	void DeleteSelected();
	void Carry(bool bCopy);
	void PutBack();
	/** Takes a saved blueprint in hand, to place it with each click until it is put away. */
	void HoldBlueprint(const FString& Path);
	/** Distances in cm. Degrees turn the parts around their middle. */
	void MoveBy(const FVector& Distance, double Degrees = 0);
	void ChangeTier(const FString& Family, int32 Mark);
	void ChangeRecipe(const FString& Machine, const FString& Recipe);
	/** Axis is 'x' or 'y'. */
	void Mirror(TCHAR Axis, bool bCopy);
	void MirrorTheRest();
	/** Asks for SuggestedSpacing along 'x', 'y' or 'z'. */
	void AskSpacing(TCHAR Axis);
	/** Step runs from one copy to the next, in cm. */
	void Repeat(const FVector& Step, int32 Count);
	/**
	 * Looks whether a second blueprint would link up with this one, as in the game's build mode Blueprint Snap & Auto Connect.
	 * Without a path that is this one once more. Side is a sign and an axis, such as "+x". Changes nothing.
	 */
	void CheckLink(const FString& Path, const FString& Side, int32 QuarterTurns);
	// These change one thing about the part that Exact is about, in cm and degrees.
	/** Axis is 0 for X, 1 for Y and 2 for the height. */
	void PlaceAt(int32 Axis, double Cm);
	void TurnTo(double Heading);
	void MakeLong(double Cm);

private:
	/** Something hidden while it is carried, and how it was. */
	struct FHidden
	{
		TWeakObjectPtr<UPrimitiveComponent> Component;
		bool bVisible;
		ECollisionEnabled::Type Collision;
	};
	struct FHiddenParts
	{
		TArray<FHidden> Shapes;
		/** Parts whose models are hidden. */
		TArray<FString> Models;
	};
	/** What the helper is asked while carrying. */
	struct FCarryAim
	{
		FVector Point = FVector::ZeroVector;
		FVector Normal = FVector::UpVector;
		FString Part;
		bool bFine = false;
		int32 Turns = 0;
		int32 Mode = 0;
		FVector Nudge = FVector::ZeroVector;
	};

	/** A power line follows the parts it joins, so it has no place of its own. */
	static bool IsPowerLine(const FString& Type) { return Type.Contains(TEXT("PowerLine")); }
	/** Tab gives the mouse to the panel and back. */
	void ShowCursor(bool bShow);
	/** Asks the helper about the selection, or about everything when nothing is selected. */
	void AskAbout(const TCHAR* What, TFunctionRef<void(FJsonObject&)> Fill = [](FJsonObject&) {});
	/** Asks for the choices and the spacing, once the selection has settled. */
	void Describe();
	void Learn(const FJsonObject& Reply);
	void HearChanged(const FJsonObject& Reply);
	void HearDescribed(const FJsonObject& Reply);
	void HearExact(const FJsonObject& Reply);
	void HearLinked(const FJsonObject& Reply);
	void HearSaved(const FJsonObject& Reply);
	/** Takes the second blueprint of the link check away again. */
	void ForgetLink();
	/** Changes the part that Exact is about. */
	void Adjust(TFunctionRef<void(FJsonObject&)> Fill);
	void StartCarrying(bool bCopy);
	void Point(const APlayerController& Player);
	void ReadSelectKeys(const APlayerController& Player);
	void ReadCarryKeys(const APlayerController& Player);
	/** Which build mode the player wants, and whether the wheel is for that. */
	void ReadModeKeys(const APlayerController& Player, int32 Wheel);
	void AskCarry(const APlayerController& Player);
	void ShowCarried(const FJsonObject& Reply);
	void Drop();
	void AskMirror(bool bSkipBlocked);
	bool Lock();
	void SelectBox(const FString& From, const FString& To);
	void SelectKind(const FString& Id);
	/** After any change to Selected. */
	void SelectionChanged();
	/** Colors the selected parts, and no others. */
	void ColorSelected();
	/** Hides a part and lets the crosshair through. */
	void Hide(const FString& Id, FHiddenParts& Into);
	/** Shows all of them as they were, and empties the list. */
	void Unhide(FHiddenParts& Parts);
	/** Hides just these parts. */
	void SetAside(const TSet<FString>& Ids);
	/** Ends what BringIntoView left: the parts in front are back, and the outline is gone. */
	void ForgetView();
	/** After the selection or the design changed. */
	void KeepView();
	TArray<TPair<FVector, FVector>> FindOutline() const;
	TArray<FVector> SightPoints() const;
	void FindBlockers(const FVector& Eye, const FVector& At, int32 Most, TSet<FString>& Found) const;
	double SeenFrom(const FVector& Eye, const TArray<FVector>& Points) const;

	IDesignHost* Host = nullptr;
	TSharedPtr<SWidget> Panel;
	/** The cursor is on screen for the panel, and not for somebody else's menu. */
	bool bCursorShown = false;
	bool bSelecting = false;
	TSet<FString> Selected;
	/** Some parts have the color of selected ones. */
	bool bColored = false;
	/** The class of every part shown. */
	TMap<FString, FString> Types;
	/** The choices are for an older selection or design. */
	bool bOutdated = false;

	/** Under the crosshair. */
	FString Pointed;
	bool bPointing = false;
	FVector PointedAt = FVector::ZeroVector;
	FVector PointedNormal = FVector::UpVector;
	/** The last part clicked, where a box starts. */
	FString Corner;
	/** Sweeping with the button held adds parts, or takes them away. */
	bool bSweeping = false;
	bool bSweepAdds = true;

	bool bCarrying = false;
	bool bCopying = false;
	/** The saved blueprint in hand. Empty while parts of the open one are carried. */
	FHandItem Blueprint;
	/** 0 until the helper has it. */
	int32 BlueprintParts = 0;
	TArray<FHandCost> BlueprintCost, LinesCost;
	TArray<FString> BlueprintModes;
	bool bChoosingMode = false;
	/** How long R has been down. Negative while it isn't. */
	float ModeHeld = -1;
	/** Where the arrow at its front starts, before it is moved. */
	FVector BlueprintFront = FVector::ZeroVector;
	int32 BlueprintLines = 0, FixedLines = 0;
	/** The helper owes an answer to a carry question. */
	bool bCarryAsked = false;
	/** That answer is about parts that were put back since. */
	bool bOldQuestion = false;
	/** The hologram is on screen. */
	bool bShown = false;
	/** It may be put down. */
	bool bCanDrop = false;
	/** Clicked, and waiting for the helper. */
	bool bDropping = false;
	/** The part that snaps, with the others following it. */
	FString HeldPart;
	bool bLocked = false;
	FCarryAim Aim;
	/** What was asked last. Not set before the first question. */
	TOptional<FCarryAim> Asked;
	FString CarryProblem;
	/** The parts that the hologram stands for. */
	FHiddenParts Carried;
	/** The parts that were in front of the selected ones when these were brought into view. */
	FHiddenParts Aside;
	TSet<FString> AsideIds;
	bool bBrought = false;
	/** What was selected then. */
	TSet<FString> BroughtFor;
	double BroughtAt = 0;
	TArray<TPair<FVector, FVector>> OutlineEdges;

	TArray<FKindCount> KindList;
	TArray<FTierChoice> TierList;
	TArray<FRecipeChoice> RecipeList;
	TArray<FDesignNote> NoteList;
	FString ReportText;
	FString LinkText;
	bool bOpenArea = false;
	TArray<FLinkLine> LinkList;
	TArray<TPair<FString, FString>> SavedList;
	bool bCanMirrorRest = false;
	TCHAR MirrorAxis = 'x';
	bool bMirrorCopy = false;
	double Spacing = 0;
	/** 0 until spacing was asked for. */
	TCHAR SpacingAxis = 0;
	bool bSpacingOutdated = false;
	/** The only selected part, if it can be put somewhere exactly. */
	FString ExactPart;
	TOptional<FExactPlace> ExactPlace;
	bool bExactOutdated = false;
	/** ExactPlace already has what the helper was asked to change. */
	bool bAdjusting = false;

	/**
	 * Something the check clicks in the panel: the button or menu with this text, or the field beside it. An
	 * option of the menu that was just opened is clicked at once, to see that no quick click is lost.
	 */
	struct FCheckClick
	{
		enum class EKind { Button, Menu, Field, Option };
		EKind Kind = EKind::Button;
		FString Text;
		/** Typed into the field. */
		FString Typed;
		/** Then Tab leaves the panel, instead of Enter. */
		bool bLeave = false;
	};
	void CheckLookAt(const FBox& Box);
	/** The selected parts are in the middle of the view, with nothing in front of most of them. */
	bool CheckSeesSelected() const;
	/** Makes CheckClicks for one of the panel's tools, or leaves it empty if this design has no use for it. False after the last tool. */
	bool CheckPanelTool(int32 Which);
	int32 CheckStep = 0;
	float CheckTime = 0;
	/** Where the check started, and where it stands now. Not set while it leaves the player alone. */
	FTransform CheckStart;
	TOptional<FTransform> CheckPose;
	/** How everything looked before the check carried something. */
	FString CheckBefore;
	/** Parts that may be joined to a power line, and are still to be tried. */
	TArray<FString> CheckMachines;
	/** Which of the panel's tools is next, what is still to be clicked for the current one, and its picture. */
	int32 CheckTool = 0;
	TArray<FCheckClick> CheckClicks;
	TWeakPtr<SWidget> CheckWidget;
	/** When the last click was, in seconds of the world. */
	double CheckClicked = 0;
	FString CheckPicture;
	/** Where the current tool should put the only selected part. Not set for the other tools. */
	TOptional<FExactPlace> CheckPlace;
	/** That part, and the X that was typed for it. The same number is typed again later, and for another part. */
	FString CheckPart;
	double CheckX = 0;
	/** The file that the helper saved last. */
	FString CheckSaved;
	/** Where the player was brought to see that part. */
	FVector CheckStood = FVector::ZeroVector;
	/** That tool may find no room, or nothing to change. */
	bool bCheckMayRefuse = false;
};
