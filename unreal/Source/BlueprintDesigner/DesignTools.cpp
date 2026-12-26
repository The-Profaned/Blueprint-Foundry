#include "DesignTools.h"

#include "Components/PrimitiveComponent.h"
#include "Components/StaticMeshComponent.h"
#include "DesignPanel.h"
#include "DesignerPawn.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "InputCoreTypes.h"
#include "Misc/Paths.h"
#include "PartView.h"
#include "PartSolids.h"
#include "PlaySettings.h"
#include "ProceduralMeshComponent.h"
#include "Screens/PlayKeys.h"
#include "Widgets/SWidget.h"

// Distances are in cm. The nudges are the same as in src/feel, which says where they come from.
// Named, and never opened with "using", because Unreal compiles several files as one.
namespace DesignToolsHelp
{
constexpr double Reach = 10000, NudgeStep = 100, FineNudgeStep = 50, WheelTurn = 90;
const FLinearColor Chosen(1, 0.55f, 0.1f);

using FValues = TArray<TSharedPtr<FJsonValue>>;

static FValues ToJson(const FVector& V)
{
	return {MakeShared<FJsonValueNumber>(V.X), MakeShared<FJsonValueNumber>(V.Y), MakeShared<FJsonValueNumber>(V.Z)};
}

static FString Text(const FJsonObject& From, const TCHAR* Name)
{
	FString Value;
	From.TryGetStringField(Name, Value);
	return Value;
}

static int32 Whole(const FJsonObject& From, const TCHAR* Name)
{
	int32 Value = 0;
	From.TryGetNumberField(Name, Value);
	return Value;
}

static bool Flag(const FJsonObject& From, const TCHAR* Name)
{
	bool bValue = false;
	From.TryGetBoolField(Name, bValue);
	return bValue;
}

/** Empty when there is no such list. */
static const FValues& List(const FJsonObject& From, const TCHAR* Name)
{
	static const FValues None;
	const FValues* Values = nullptr;
	return From.TryGetArrayField(Name, Values) ? *Values : None;
}

/** Words with the names of keys in place of {0}, {1} and so on, as the player has set them. The usual ones for the mouse and Ctrl are short. */
static FString WithKeys(const FText& Words, std::initializer_list<FKey> Keys)
{
	static const TMap<FKey, FText> Short = {{EKeys::LeftControl, INVTEXT("Ctrl")}, {EKeys::LeftMouseButton, INVTEXT("click")}, {EKeys::RightMouseButton, INVTEXT("right click")}};
	FFormatOrderedArguments Names;
	for (const FKey& Key : Keys) Names.Add(Short.Contains(Key) && FPlayKeys::IsUsual(Key) ? Short[Key] : FPlayKeys::Say(Key));
	return FText::Format(Words, Names).ToString();
}

/** The keys that nudge, all six. */
static FString NudgeKeys()
{
	return WithKeys(INVTEXT("{0}, {1}, {2}, {3}, {4} and {5} nudge"), {EKeys::Up, EKeys::Down, EKeys::Left, EKeys::Right, EKeys::PageUp, EKeys::PageDown});
}

static FString TurnKeys()
{
	const bool bWheel = FPlayKeys::IsUsual(EKeys::MouseScrollUp) && FPlayKeys::IsUsual(EKeys::MouseScrollDown);
	return bWheel ? TEXT("wheel turns") : WithKeys(INVTEXT("{0} and {1} turn"), {EKeys::MouseScrollUp, EKeys::MouseScrollDown});
}

static bool IsControlDown(const APlayerController& Player)
{
	return Player.IsInputKeyDown(EKeys::LeftControl) || Player.IsInputKeyDown(EKeys::RightControl);
}

/** The nudge that was just pressed, along the axes nearest to where the camera looks. Zero if none was. */
static FVector PressedNudge(const APlayerController& Player)
{
	const auto Pressed = [&Player](const FKey& Key) { return Player.WasInputKeyJustPressed(Key) ? 1.0 : 0.0; };
	const double Step = IsControlDown(Player) ? FineNudgeStep : NudgeStep;
	const double Forward = (Pressed(EKeys::Up) - Pressed(EKeys::Down)) * Step;
	const double Right = (Pressed(EKeys::Right) - Pressed(EKeys::Left)) * Step;
	const double Up = (Pressed(EKeys::PageUp) - Pressed(EKeys::PageDown)) * Step;
	// Facing +X, +Y is on the right.
	static constexpr double Cos[] = {1, 0, -1, 0}, Sin[] = {0, 1, 0, -1};
	const int32 Quarter = ((FMath::RoundToInt32(Player.GetControlRotation().Yaw / 90) % 4) + 4) % 4;
	return FVector(Forward * Cos[Quarter] - Right * Sin[Quarter], Forward * Sin[Quarter] + Right * Cos[Quarter], Up);
}

static bool IsAltDown(const APlayerController& Player)
{
	return Player.IsInputKeyDown(EKeys::LeftAlt) || Player.IsInputKeyDown(EKeys::RightAlt);
}

/** Turns of the wheel. Up turns to the right. With Alt it changes the row of the hotbar instead. */
static int32 PressedTurns(const APlayerController& Player)
{
	if (IsAltDown(Player)) return 0;
	// A fast wheel turns several notches in one frame, which its keys would count as one.
	return FMath::RoundToInt32(Player.GetInputAnalogKeyState(EKeys::MouseWheelAxis));
}
}

void UDesignTools::Start(IDesignHost& InHost)
{
	Host = &InHost;
}

void UDesignTools::SetSelecting(bool bOn)
{
	PutBack();
	if (bSelecting == bOn) return;
	ForgetLink();
	bSelecting = bOn;
	bSweeping = false;
	// Nobody kept the choices up to date while this was off.
	bOutdated = true;
	KeepView();
	ColorSelected();
	if (bOn)
	{
		Panel = AddDesignPanel(*GetWorld(), *this, FSimpleDelegate::CreateUObject(this, &UDesignTools::ShowCursor, false));
		if (Host) Host->AskHelper(TEXT("worlds"), [](FJsonObject&) {});
	}
	else
	{
		ShowCursor(false);
		RemoveDesignPanel(*GetWorld(), Panel);
	}
	OnChanged.Broadcast();
}

void UDesignTools::EndPlay(const EEndPlayReason::Type Reason)
{
	if (GetWorld()) RemoveDesignPanel(*GetWorld(), Panel);
	Super::EndPlay(Reason);
}

void UDesignTools::ShowCursor(bool bShow)
{
	APlayerController* Player = GetWorld()->GetFirstPlayerController();
	if (!Player || bCursorShown == bShow) return;
	bCursorShown = bShow;
	Player->SetShowMouseCursor(bShow);
	if (!bShow)
	{
		Player->SetInputMode(FInputModeGameOnly());
		return;
	}
	FInputModeGameAndUI Mode;
	Mode.SetHideCursorDuringCapture(false);
	Mode.SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock);
	Player->SetInputMode(Mode);
}

// Every frame --------------------------------------------------------------------------------

bool UDesignTools::Update(APlayerController& Player)
{
	if (!Host) return false;
	const auto Pressed = [&Player](const FKey& Key) { return Player.WasInputKeyJustPressed(Key); };
	// The cursor of somebody else's menu.
	const bool bMenu = Player.bShowMouseCursor && !bCursorShown;
	if (!IsSelecting())
	{
		if (bMenu || Types.IsEmpty() || !Pressed(EKeys::V)) return false;
		SetSelecting(true);
		return true;
	}
	// These take something else in hand, which the host does with the same key press.
	static const FKey Others[] = {EKeys::One, EKeys::Two, EKeys::Three, EKeys::Four, EKeys::Five, EKeys::Six, EKeys::Seven, EKeys::Eight,
		EKeys::Nine, EKeys::Zero, EKeys::F, EKeys::Q, EKeys::X, EKeys::MiddleMouseButton};
	const bool bKeeps = IsHolding() && DesignToolsHelp::IsAltDown(Player);
	for (const FKey& Key : Others)
		// Alt with a number puts a held blueprint in the hotbar.
		if (Pressed(Key) && !bKeeps)
		{
			SetSelecting(false);
			return false;
		}
	if (Pressed(EKeys::V))
	{
		// From a held blueprint it goes on to selecting, if there is anything to select.
		SetSelecting(!bSelecting && !Types.IsEmpty());
		return true;
	}
	if (Pressed(EKeys::Tab) && !bMenu && bSelecting) ShowCursor(!bCursorShown);

	Point(Player);
	// While the cursor shows, the mouse and the keys belong to the panel.
	if (Player.bShowMouseCursor) bSweeping = false;
	else if (bCarrying) ReadCarryKeys(Player);
	else ReadSelectKeys(Player);
	// The panel may still show the parts selected before these were picked up. The slow spacing can wait.
	if (bSelecting && (!bCarrying || bOutdated)) Describe();
	if (bCarrying) AskCarry(Player);
	return true;
}

void UDesignTools::Point(const APlayerController& Player)
{
	Pointed.Empty();
	FVector From;
	FRotator View;
	Player.GetPlayerViewPoint(From, View);
	FHitResult Hit;
	bPointing = UPartSolids::Trace(*GetWorld(), Hit, From, From + View.Vector() * DesignToolsHelp::Reach);
	if (!bPointing) return;
	PointedAt = Hit.ImpactPoint;
	PointedNormal = UPartSolids::Facing(*GetWorld(), Hit, View.Vector());
	// The host tags each part's shape with its id.
	if (const UPrimitiveComponent* Component = Hit.GetComponent())
		for (const FName& Tag : Component->ComponentTags)
			if (Types.Contains(Tag.ToString())) Pointed = Tag.ToString();
}

void UDesignTools::ReadSelectKeys(const APlayerController& Player)
{
	const auto Pressed = [&Player](const FKey& Key) { return Player.WasInputKeyJustPressed(Key); };
	const bool bControl = DesignToolsHelp::IsControlDown(Player);

	if (Pressed(EKeys::Escape) || Pressed(EKeys::RightMouseButton))
	{
		if (Selected.IsEmpty()) SetSelecting(false);
		else ClearSelection();
		return;
	}
	if (Pressed(EKeys::LeftMouseButton))
	{
		const bool bShift = Player.IsInputKeyDown(EKeys::LeftShift) || Player.IsInputKeyDown(EKeys::RightShift);
		if (bShift && !Pointed.IsEmpty() && Types.Contains(Corner)) SelectBox(Corner, Pointed);
		else
		{
			bSweepAdds = !bControl || !Selected.Contains(Pointed);
			Corner = Pointed;
			bSweeping = true;
			if (!bControl && !Selected.IsEmpty())
			{
				Selected.Empty();
				SelectionChanged();
			}
		}
	}
	// A quick click is over again in the frame that it began in.
	else if (!Player.IsInputKeyDown(EKeys::LeftMouseButton)) bSweeping = false;
	if (bSweeping && !Pointed.IsEmpty() && Selected.Contains(Pointed) != bSweepAdds)
	{
		if (bSweepAdds) Selected.Add(Pointed);
		else Selected.Remove(Pointed);
		SelectionChanged();
	}

	if (Pressed(Shortcuts::SelectAll)) SelectAll();
	// The web editor has F for this, but here that dismantles, as in the game.
	if (Pressed(EKeys::Home)) BringIntoView();
	if (Pressed(EKeys::G) && !Pointed.IsEmpty()) SelectKind(Pointed);
	if (Pressed(EKeys::Delete)) DeleteSelected();
	// Without a selection, moving would mean the whole design, which a stray key shouldn't.
	if (!Selected.IsEmpty())
	{
		const FVector Distance = DesignToolsHelp::PressedNudge(Player);
		const int32 Turned = DesignToolsHelp::PressedTurns(Player);
		if (!Distance.IsZero() || Turned != 0) MoveBy(Distance, Turned * DesignToolsHelp::WheelTurn);
	}
	if (Pressed(EKeys::M)) Carry(false);
	else if (Pressed(Shortcuts::Duplicate)) Carry(true);
}

// Selecting ----------------------------------------------------------------------------------

void UDesignTools::Select(const TArray<FString>& Ids)
{
	PutBack();
	Selected.Empty();
	for (const FString& Id : Ids)
		if (Types.Contains(Id)) Selected.Add(Id);
	SelectionChanged();
}

void UDesignTools::SelectAll()
{
	TArray<FString> Ids;
	Types.GetKeys(Ids);
	Select(Ids);
}

void UDesignTools::SelectKind(const FString& Id)
{
	const FString Kind = Types.FindRef(Id);
	TArray<FString> Ids;
	for (const TPair<FString, FString>& Part : Types)
		if (Part.Value == Kind) Ids.Add(Part.Key);
	Select(Ids);
}

/** Selects the parts whose middle is in the box around these two. */
void UDesignTools::SelectBox(const FString& From, const FString& To)
{
	const TMap<FString, FShownPart>& Parts = Host->PartsOnScreen().All();
	const FShownPart* First = Parts.Find(From);
	const FShownPart* Last = Parts.Find(To);
	if (!First || !Last || !First->Shape || !Last->Shape) return;
	const FBox Box = First->Shape->Bounds.GetBox() + Last->Shape->Bounds.GetBox();
	TArray<FString> Ids;
	for (const TPair<FString, FShownPart>& Part : Parts)
		if (Part.Value.Shape && Box.IsInsideOrOn(Part.Value.Shape->Bounds.Origin)) Ids.Add(Part.Key);
	Select(Ids);
}

void UDesignTools::SelectionChanged()
{
	bOutdated = true;
	if (SpacingAxis) bSpacingOutdated = true;
	Spacing = 0;
	const FString Only = Selected.Num() == 1 ? *Selected.CreateConstIterator() : FString();
	const FString Next = IsPowerLine(Types.FindRef(Only)) ? FString() : Only;
	// For the same part the old values stay until the answer, so that its fields don't come and go.
	if (Next != ExactPart) ExactPlace.Reset();
	ExactPart = Next;
	bExactOutdated = !ExactPart.IsEmpty();
	KeepView();
	ColorSelected();
	OnChanged.Broadcast();
}

void UDesignTools::ColorSelected()
{
	// While this is off, the colors belong to whoever else uses them, such as dismantling.
	if (!Host || (!bSelecting && !bColored)) return;
	bColored = bSelecting;
	Host->PartsOnScreen().Highlight(bSelecting ? Selected : TSet<FString>(), DesignToolsHelp::Chosen);
}

// Asking the helper --------------------------------------------------------------------------

void UDesignTools::AskAbout(const TCHAR* What, TFunctionRef<void(FJsonObject&)> Fill)
{
	if (!Host || Types.IsEmpty()) return;
	Host->AskHelper(What, [&](FJsonObject& Request)
	{
		if (!Selected.IsEmpty())
		{
			DesignToolsHelp::FValues Ids;
			for (const FString& Id : Selected) Ids.Add(MakeShared<FJsonValueString>(Id));
			Request.SetArrayField(TEXT("ids"), Ids);
		}
		Fill(Request);
	});
}

void UDesignTools::Describe()
{
	if (bSweeping || Types.IsEmpty() || Host->IsHelperBusy()) return;
	if (bOutdated)
	{
		bOutdated = false;
		AskAbout(TEXT("describe"));
	}
	else if (bExactOutdated)
	{
		bExactOutdated = false;
		Host->AskHelper(TEXT("exact"), [this](FJsonObject& Request) { Request.SetStringField(TEXT("id"), ExactPart); });
	}
	else if (bSpacingOutdated)
	{
		bSpacingOutdated = false;
		AskAbout(TEXT("spacing"), [this](FJsonObject& Request) { Request.SetStringField(TEXT("axis"), FString::Chr(SpacingAxis)); });
	}
}

void UDesignTools::AskSpacing(TCHAR Axis)
{
	if (Axis == SpacingAxis) return;
	SpacingAxis = Axis;
	bSpacingOutdated = true;
	Spacing = 0;
}

void UDesignTools::DeleteSelected()
{
	if (Selected.IsEmpty()) return;
	PutBack();
	AskAbout(TEXT("remove"));
}

void UDesignTools::MoveBy(const FVector& Distance, double Degrees)
{
	PutBack();
	AskAbout(TEXT("move"), [&](FJsonObject& Request)
	{
		Request.SetArrayField(TEXT("by"), DesignToolsHelp::ToJson(Distance));
		Request.SetNumberField(TEXT("degrees"), Degrees);
	});
}

void UDesignTools::ChangeTier(const FString& Family, int32 Mark)
{
	PutBack();
	AskAbout(TEXT("tier"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("family"), Family);
		Request.SetNumberField(TEXT("mark"), Mark);
	});
}

void UDesignTools::ChangeRecipe(const FString& Machine, const FString& Recipe)
{
	PutBack();
	AskAbout(TEXT("recipe"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("machine"), Machine);
		Request.SetStringField(TEXT("recipe"), Recipe);
	});
}

void UDesignTools::Mirror(TCHAR Axis, bool bCopy)
{
	MirrorAxis = Axis;
	bMirrorCopy = bCopy;
	AskMirror(false);
}

void UDesignTools::MirrorTheRest()
{
	if (bCanMirrorRest) AskMirror(true);
}

void UDesignTools::AskMirror(bool bSkipBlocked)
{
	PutBack();
	AskAbout(TEXT("mirror"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("axis"), FString::Chr(MirrorAxis));
		Request.SetBoolField(TEXT("copy"), bMirrorCopy);
		Request.SetBoolField(TEXT("skipBlocked"), bSkipBlocked);
	});
}

void UDesignTools::Repeat(const FVector& Step, int32 Count)
{
	PutBack();
	AskAbout(TEXT("repeat"), [&](FJsonObject& Request)
	{
		Request.SetArrayField(TEXT("step"), DesignToolsHelp::ToJson(Step));
		Request.SetNumberField(TEXT("count"), Count);
	});
}

void UDesignTools::CheckLink(const FString& Path, const FString& Side, int32 QuarterTurns)
{
	PutBack();
	if (!Host) return;
	Host->AskHelper(bOpenArea ? TEXT("links") : TEXT("link"), [&](FJsonObject& Request)
	{
		if (bOpenArea) return;
		if (!Path.IsEmpty()) Request.SetStringField(TEXT("path"), Path);
		Request.SetStringField(TEXT("side"), Side);
		Request.SetNumberField(TEXT("turns"), QuarterTurns);
	});
}

void UDesignTools::ForgetLink()
{
	if (LinkText.IsEmpty()) return;
	LinkText.Empty();
	LinkList.Empty();
	Host->PartsOnScreen().HideGhost();
}

void UDesignTools::PlaceAt(int32 Axis, double Cm)
{
	if (!ExactPlace) return;
	ExactPlace->At[Axis] = Cm;
	Adjust([this](FJsonObject& Request) { Request.SetArrayField(TEXT("at"), DesignToolsHelp::ToJson(ExactPlace->At)); });
}

void UDesignTools::TurnTo(double Heading)
{
	if (!ExactPlace) return;
	Heading = FRotator::NormalizeAxis(Heading);
	// All the way round is no change.
	if (FMath::IsNearlyZero(FMath::FindDeltaAngleDegrees(ExactPlace->Heading, Heading), 0.0005)) return;
	ExactPlace->Heading = Heading;
	Adjust([Heading](FJsonObject& Request) { Request.SetNumberField(TEXT("heading"), Heading); });
}

void UDesignTools::MakeLong(double Cm)
{
	if (!ExactPlace || !ExactPlace->Length) return;
	ExactPlace->Length = Cm;
	Adjust([Cm](FJsonObject& Request) { Request.SetNumberField(TEXT("length"), Cm); });
}

void UDesignTools::Adjust(TFunctionRef<void(FJsonObject&)> Fill)
{
	PutBack();
	bAdjusting = true;
	Host->AskHelper(TEXT("adjust"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("id"), ExactPart);
		Fill(Request);
	});
}

// Carrying -----------------------------------------------------------------------------------

void UDesignTools::Carry(bool bCopy)
{
	if (!Host || bCarrying) return;
	SetSelecting(true);
	if (Selected.IsEmpty() && !Pointed.IsEmpty()) Select({Pointed});
	if (Selected.IsEmpty())
	{
		ReportText = TEXT("Select some parts first.");
		NoteList.Empty();
		OnChanged.Broadcast();
		return;
	}
	// What is carried may go anywhere, so everything has to be there.
	ForgetView();
	bSweeping = false;
	StartCarrying(bCopy);
	// The part under the crosshair is the one the person thinks of. Otherwise the helper picks one.
	HeldPart = Selected.Contains(Pointed) ? Pointed : FString();
	OnChanged.Broadcast();
}

void UDesignTools::HoldBlueprint(const FString& Path)
{
	if (!Host) return;
	SetSelecting(false);
	Blueprint = {Path, false, FPaths::GetBaseFilename(Path)};
	BlueprintParts = BlueprintLines = FixedLines = 0;
	BlueprintCost.Empty();
	LinesCost.Empty();
	BlueprintModes.Empty();
	// As with a copy, no part of the design is hidden.
	StartCarrying(true);
	// While this isn't answered, the helper is busy, so it isn't asked yet where the blueprint would go.
	Host->AskHelper(TEXT("hold"), [&Path](FJsonObject& Request) { Request.SetStringField(TEXT("path"), Path); });
}

void UDesignTools::StartCarrying(bool bCopy)
{
	ForgetLink();
	bCarrying = true;
	bCopying = bCopy;
	bCanDrop = false;
	bDropping = false;
	bLocked = false;
	bOldQuestion = bCarryAsked;
	Aim = FCarryAim();
	Asked.Reset();
	CarryProblem.Empty();
	HeldPart.Empty();
	bShown = false;
	// That of the part that was in hand.
	Host->PartsOnScreen().HideGhost();
}

/** Ends carrying and shows everything as it was. */
void UDesignTools::PutBack()
{
	if (!bCarrying) return;
	bCarrying = false;
	bChoosingMode = false;
	ModeHeld = -1;
	Blueprint = {};
	bCanDrop = false;
	bDropping = false;
	Unhide(Carried);
	bShown = false;
	Host->PartsOnScreen().HideGhost();
	OnChanged.Broadcast();
}

void UDesignTools::Hide(const FString& Id, FHiddenParts& Into)
{
	const FShownPart* Part = Host->PartsOnScreen().All().Find(Id);
	if (!Part) return;
	TArray<UPrimitiveComponent*> Shapes = {Part->Shape, Part->Solid};
	if (Part->Solid)
	{
		for (ULadderZone* Ladder : Part->Solid->Ladders) Shapes.Add(Ladder);
		for (USolidPart* Each : Part->Solid->Moving) Shapes.Add(Each);
	}
	for (UPrimitiveComponent* Shape : Shapes)
	{
		if (!Shape) continue;
		Into.Shapes.Add({Shape, Shape->GetVisibleFlag(), Shape->GetCollisionEnabled()});
		Shape->SetVisibility(false);
		Shape->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	}
	Host->PartsOnScreen().SetHidden(Id, true);
	Into.Models.Add(Id);
}

void UDesignTools::Unhide(FHiddenParts& Parts)
{
	for (const FHidden& Was : Parts.Shapes)
	{
		// Parts that were taken away or replaced in the meantime are gone.
		UPrimitiveComponent* Component = Was.Component.Get();
		if (!Component) continue;
		Component->SetVisibility(Was.bVisible);
		Component->SetCollisionEnabled(Was.Collision);
	}
	for (const FString& Id : Parts.Models) Host->PartsOnScreen().SetHidden(Id, false);
	Parts = FHiddenParts();
}

void UDesignTools::ReadCarryKeys(const APlayerController& Player)
{
	const auto Pressed = [&Player](const FKey& Key) { return Player.WasInputKeyJustPressed(Key); };
	if (Pressed(EKeys::Escape) || Pressed(EKeys::RightMouseButton))
	{
		const bool bToMenu = IsHolding();
		PutBack();
		if (bToMenu) Host->OpenBlueprints();
		return;
	}
	if (bDropping) return;
	const int32 Wheel = DesignToolsHelp::PressedTurns(Player);
	ReadModeKeys(Player, Wheel);
	if (!bChoosingMode) Aim.Turns += Wheel;
	if (Pressed(EKeys::H))
	{
		if (!bLocked) Lock();
		else
		{
			bLocked = false;
			Aim.Nudge = FVector::ZeroVector;
		}
	}
	const FVector Distance = DesignToolsHelp::PressedNudge(Player);
	if (!Distance.IsZero() && (bLocked || Lock())) Aim.Nudge += Distance;
	if (Pressed(EKeys::LeftMouseButton) && bCanDrop)
	{
		bDropping = true;
		// The helper puts down what it was asked about last, so that has to be on screen first.
		if (!bCarryAsked) Drop();
	}
}

void UDesignTools::ReadModeKeys(const APlayerController& Player, int32 Wheel)
{
	const int32 Count = IsHolding() ? BlueprintModes.Num() : 0;
	const bool bWasChoosing = bChoosingMode;
	int32 Steps = 0;
	// As for parts: it changes when R is let go, unless that was held to choose from the list.
	if (Player.WasInputKeyJustPressed(EKeys::R)) ModeHeld = 0;
	else if (ModeHeld >= 0) ModeHeld += Player.GetWorld()->GetDeltaSeconds();
	bChoosingMode = ModeHeld >= ModeHold && Count > 1;
	if (ModeHeld >= 0 && !Player.IsInputKeyDown(EKeys::R))
	{
		if (ModeHeld < ModeHold) Steps = 1;
		ModeHeld = -1;
		bChoosingMode = false;
	}
	// Up goes to the one above in the list.
	if (bChoosingMode) Steps = -Wheel;
	if (Count > 0) Aim.Mode = ((Aim.Mode + Steps) % Count + Count) % Count;
	if (Steps != 0 || bWasChoosing != bChoosingMode) OnChanged.Broadcast();
}

/** Holds the parts where they are. False while they aren't anywhere. */
bool UDesignTools::Lock()
{
	if (!Asked) return false;
	const int32 Turned = Aim.Turns, Mode = Aim.Mode;
	Aim = *Asked;
	Aim.Turns = Turned;
	Aim.Mode = Mode;
	return bLocked = true;
}

void UDesignTools::AskCarry(const APlayerController& Player)
{
	if (bDropping) return;
	if (!bLocked)
	{
		if (!bPointing)
		{
			bCanDrop = false;
			Asked.Reset();
			bShown = false;
			Host->PartsOnScreen().HideGhost();
			return;
		}
		Aim.Point = PointedAt;
		Aim.Normal = PointedNormal;
		Aim.Part = Pointed;
		Aim.bFine = DesignToolsHelp::IsControlDown(Player);
	}
	if (bCarryAsked || Host->IsHelperBusy()) return;
	if (Asked && Asked->Point.Equals(Aim.Point, 0.01) && Asked->Normal.Equals(Aim.Normal, 0.01) && Asked->Part == Aim.Part && Asked->bFine == Aim.bFine
		&& Asked->Turns == Aim.Turns && Asked->Mode == Aim.Mode && Asked->Nudge == Aim.Nudge) return;
	Asked = Aim;
	bCarryAsked = true;
	const auto Fill = [this](FJsonObject& Request)
	{
		if (!HeldPart.IsEmpty()) Request.SetStringField(TEXT("held"), HeldPart);
		Request.SetBoolField(TEXT("copy"), bCopying);
		Request.SetNumberField(TEXT("turns"), Aim.Turns);
		Request.SetArrayField(TEXT("point"), DesignToolsHelp::ToJson(Aim.Point));
		Request.SetArrayField(TEXT("normal"), DesignToolsHelp::ToJson(Aim.Normal));
		if (!Aim.Part.IsEmpty()) Request.SetStringField(TEXT("part"), Aim.Part);
		Request.SetBoolField(TEXT("fine"), Aim.bFine);
		Request.SetArrayField(TEXT("nudge"), DesignToolsHelp::ToJson(Aim.Nudge));
		Request.SetBoolField(TEXT("shown"), bShown);
		if (IsHolding() && BlueprintModes.IsValidIndex(Aim.Mode)) Request.SetStringField(TEXT("mode"), BlueprintModes[Aim.Mode]);
	};
	// A blueprint can also be placed where there are no parts yet.
	if (IsHolding()) Host->AskHelper(TEXT("stamp"), Fill);
	else AskAbout(TEXT("carry"), Fill);
}

void UDesignTools::ShowCarried(const FJsonObject& Reply)
{
	// Each shape is sent once, so it has to be kept even if the answer comes too late.
	Host->PartsOnScreen().LearnShapes(Reply);
	bCarryAsked = false;
	const bool bOld = bOldQuestion;
	bOldQuestion = false;
	// Asked is empty when the crosshair has left everything since the question.
	if (bOld || !bCarrying || !Asked) return;
	const DesignToolsHelp::FValues* Ghosts = nullptr;
	// Without ghosts, those on screen are still right.
	if (Reply.TryGetArrayField(TEXT("ghosts"), Ghosts))
	{
		Host->PartsOnScreen().ShowGhosts(Reply);
		bShown = true;
		if (IsHolding()) Host->PartsOnScreen().ShowFront(FTransform(BlueprintFront) * ToTransform(DesignToolsHelp::List(Reply, TEXT("move"))));
		// The same parts every time, so once is enough. A copy leaves the originals where they are.
		if (!bCopying && Carried.Models.IsEmpty())
			for (const TSharedPtr<FJsonValue>& Value : *Ghosts)
				if (const TSharedPtr<FJsonObject> Ghost = Value->AsObject()) Hide(DesignToolsHelp::Text(*Ghost, TEXT("id")), Carried);
	}
	HeldPart = DesignToolsHelp::Text(Reply, TEXT("held"));
	if (IsHolding())
	{
		BlueprintLines = DesignToolsHelp::Whole(Reply, TEXT("lines"));
		FixedLines = DesignToolsHelp::Whole(Reply, TEXT("locked"));
		LinesCost = FHandCost::Of(Reply, TEXT("extra"));
		OnChanged.Broadcast();
	}
	CarryProblem = DesignToolsHelp::Text(Reply, TEXT("problem"));
	bCanDrop = bShown && DesignToolsHelp::Text(Reply, TEXT("state")) != TEXT("blocked");
	if (!bDropping) return;
	if (bCanDrop) Drop();
	else bDropping = false;
}

void UDesignTools::Drop()
{
	Host->AskHelper(IsHolding() ? TEXT("build") : TEXT("drop"), [](FJsonObject&) {});
}

// Hearing the helper -------------------------------------------------------------------------

bool UDesignTools::Hear(const FJsonObject& Reply)
{
	const FString Is = DesignToolsHelp::Text(Reply, TEXT("is"));
	if (Is == TEXT("described")) HearDescribed(Reply);
	else if (Is == TEXT("exact")) HearExact(Reply);
	else if (Is == TEXT("linked")) HearLinked(Reply);
	else if (Is == TEXT("spacing"))
	{
		// An answer about an older selection is of no use.
		if (bSpacingOutdated) return true;
		Reply.TryGetNumberField(TEXT("cm"), Spacing);
		OnChanged.Broadcast();
	}
	else if (Is == TEXT("carried")) ShowCarried(Reply);
	else if (Is == TEXT("held"))
	{
		// Another one may have been taken since.
		if (DesignToolsHelp::Text(Reply, TEXT("path")) != Blueprint.Id) return true;
		Blueprint.Look(Reply);
		BlueprintParts = DesignToolsHelp::Whole(Reply, TEXT("parts"));
		BlueprintCost = FHandCost::Of(Reply);
		for (const TSharedPtr<FJsonValue>& Mode : DesignToolsHelp::List(Reply, TEXT("modes"))) BlueprintModes.Add(Mode->AsString());
		const DesignToolsHelp::FValues& N = DesignToolsHelp::List(Reply, TEXT("arrow"));
		if (N.Num() == 3) BlueprintFront = FVector(N[0]->AsNumber(), N[1]->AsNumber(), N[2]->AsNumber());
		OnChanged.Broadcast();
	}
	else if (Is == TEXT("locked"))
	{
		// Its lines are fixed now, and it can still be moved until the next click.
		bDropping = false;
		Asked.Reset();
	}
	else
	{
		if (Is == TEXT("opened")) bOpenArea = Reply.HasField(TEXT("isArea"));
		if (Is == TEXT("opened") || Is == TEXT("changed")) HearChanged(Reply);
		else if (Is == TEXT("worlds")) HearSaved(Reply);
		else if (Is == TEXT("saved")) CheckSaved = DesignToolsHelp::Text(Reply, TEXT("path"));
		else if (Is == TEXT("failed"))
		{
			// The fields should show what the part still is.
			if (bAdjusting) bExactOutdated = !ExactPart.IsEmpty();
			bAdjusting = false;
			const FString To = DesignToolsHelp::Text(Reply, TEXT("to"));
			const bool bCarry = To == TEXT("carry") || To == TEXT("stamp");
			// Asking the same again every frame wouldn't help, and a blueprint that couldn't be taken isn't in hand.
			if ((bCarry && !bOldQuestion) || (To == TEXT("hold") && DesignToolsHelp::Text(Reply, TEXT("path")) == Blueprint.Id)) PutBack();
			if (bCarry) bCarryAsked = bOldQuestion = false;
			bDropping = false;
			// After any failure the hologram is gone, so it has to be sent again.
			Asked.Reset();
			bShown = false;
			ForgetLink();
			OnChanged.Broadcast();
		}
		return false;
	}
	return true;
}

/** Keeps the list of parts in step. */
void UDesignTools::Learn(const FJsonObject& Reply)
{
	for (const TSharedPtr<FJsonValue>& Id : DesignToolsHelp::List(Reply, TEXT("removed"))) Types.Remove(Id->AsString());
	for (const TSharedPtr<FJsonValue>& Value : DesignToolsHelp::List(Reply, TEXT("added")))
	{
		const TSharedPtr<FJsonObject> Part = Value->AsObject();
		if (!Part) continue;
		Types.Add(DesignToolsHelp::Text(*Part, TEXT("id")), DesignToolsHelp::Text(*Part, TEXT("type")));
	}
}

void UDesignTools::HearLinked(const FJsonObject& Reply)
{
	// Each shape is sent once, so it has to be kept even if the answer comes too late.
	Host->PartsOnScreen().LearnShapes(Reply);
	if (!bSelecting || bCarrying) return;
	ForgetLink();
	Host->PartsOnScreen().ShowGhosts(Reply);
	LinkText = DesignToolsHelp::Text(Reply, TEXT("done"));
	for (const TSharedPtr<FJsonValue>& Value : DesignToolsHelp::List(Reply, TEXT("lines")))
	{
		const TSharedPtr<FJsonObject> Said = Value->AsObject();
		FLinkLine& Line = LinkList.Add_GetRef({DesignToolsHelp::Text(*Said, TEXT("is")), DesignToolsHelp::Text(*Said, TEXT("text"))});
		for (const TSharedPtr<FJsonValue>& Id : DesignToolsHelp::List(*Said, TEXT("partIds"))) Line.Parts.Add(Id->AsString());
	}
	OnChanged.Broadcast();
}

void UDesignTools::HearSaved(const FJsonObject& Reply)
{
	SavedList.Empty();
	const DesignToolsHelp::FValues& Worlds = DesignToolsHelp::List(Reply, TEXT("worlds"));
	for (const TSharedPtr<FJsonValue>& World : Worlds)
		for (const TSharedPtr<FJsonValue>& Value : DesignToolsHelp::List(*World->AsObject(), TEXT("blueprints")))
		{
			const FString Name = DesignToolsHelp::Text(*Value->AsObject(), TEXT("name"));
			SavedList.Emplace(DesignToolsHelp::Text(*Value->AsObject(), TEXT("path")),
				Worlds.Num() > 1 ? FString::Printf(TEXT("%s (%s)"), *Name, *DesignToolsHelp::Text(*World->AsObject(), TEXT("name"))) : Name);
		}
	if (bSelecting) OnChanged.Broadcast();
}

void UDesignTools::HearChanged(const FJsonObject& Reply)
{
	ForgetLink();
	const bool bOpened = DesignToolsHelp::Text(Reply, TEXT("is")) == TEXT("opened");
	if (IsHolding() && !bOpened)
	{
		// It stays in hand for the next click, turned the same way and in the same mode.
		const int32 Turns = Aim.Turns, Mode = Aim.Mode;
		StartCarrying(true);
		Aim.Turns = Turns;
		Aim.Mode = Mode;
	}
	// Whatever else is being carried has been put down, or isn't what it was.
	else PutBack();
	bAdjusting = false;
	if (bOpened)
	{
		Types.Empty();
		Selected.Empty();
		Corner.Empty();
	}
	Learn(Reply);

	const DesignToolsHelp::FValues* Next = nullptr;
	if (Reply.TryGetArrayField(TEXT("selected"), Next))
	{
		Selected.Empty();
		for (const TSharedPtr<FJsonValue>& Id : *Next) Selected.Add(Id->AsString());
	}
	for (auto It = Selected.CreateIterator(); It; ++It)
		if (!Types.Contains(*It)) It.RemoveCurrent();

	ReportText = DesignToolsHelp::Text(Reply, TEXT("done"));
	bCanMirrorRest = DesignToolsHelp::Flag(Reply, TEXT("canSkip"));
	NoteList.Empty();
	for (const TSharedPtr<FJsonValue>& Value : DesignToolsHelp::List(Reply, TEXT("notes")))
	{
		const TSharedPtr<FJsonObject> Said = Value->AsObject();
		if (!Said) continue;
		FDesignNote& Note = NoteList.AddDefaulted_GetRef();
		Note.bBlocked = DesignToolsHelp::Text(*Said, TEXT("severity")) == TEXT("blocked");
		Note.Message = DesignToolsHelp::Text(*Said, TEXT("message"));
		for (const TSharedPtr<FJsonValue>& Id : DesignToolsHelp::List(*Said, TEXT("partIds"))) Note.Parts.Add(Id->AsString());
	}
	SelectionChanged();
}

void UDesignTools::HearDescribed(const FJsonObject& Reply)
{
	KindList.Empty();
	TierList.Empty();
	RecipeList.Empty();
	const auto Each = [&Reply](const TCHAR* Name, TFunctionRef<void(const FJsonObject&)> Read)
	{
		for (const TSharedPtr<FJsonValue>& Value : DesignToolsHelp::List(Reply, Name))
			if (const TSharedPtr<FJsonObject> Entry = Value->AsObject()) Read(*Entry);
	};
	Each(TEXT("kinds"), [this](const FJsonObject& Entry)
	{
		KindList.Add({DesignToolsHelp::Text(Entry, TEXT("type")), DesignToolsHelp::Text(Entry, TEXT("name")), DesignToolsHelp::Whole(Entry, TEXT("count"))});
	});
	Each(TEXT("tiers"), [this](const FJsonObject& Entry)
	{
		FTierChoice& Choice = TierList.AddDefaulted_GetRef();
		Choice.Family = DesignToolsHelp::Text(Entry, TEXT("family"));
		Choice.Name = DesignToolsHelp::Text(Entry, TEXT("name"));
		Choice.Count = DesignToolsHelp::Whole(Entry, TEXT("count"));
		Choice.Mark = DesignToolsHelp::Whole(Entry, TEXT("mark"));
		for (const TSharedPtr<FJsonValue>& Mark : DesignToolsHelp::List(Entry, TEXT("marks"))) Choice.Marks.Add(static_cast<int32>(Mark->AsNumber()));
	});
	Each(TEXT("recipes"), [this](const FJsonObject& Entry)
	{
		FRecipeChoice& Choice = RecipeList.AddDefaulted_GetRef();
		Choice.Machine = DesignToolsHelp::Text(Entry, TEXT("machine"));
		Choice.Name = DesignToolsHelp::Text(Entry, TEXT("name"));
		Choice.Count = DesignToolsHelp::Whole(Entry, TEXT("count"));
		Choice.Recipe = DesignToolsHelp::Text(Entry, TEXT("recipe"));
		Choice.bMixed = DesignToolsHelp::Flag(Entry, TEXT("mixed"));
		for (const TSharedPtr<FJsonValue>& Value : DesignToolsHelp::List(Entry, TEXT("options")))
			if (const TSharedPtr<FJsonObject> Option = Value->AsObject()) Choice.Options.Add({DesignToolsHelp::Text(*Option, TEXT("path")), DesignToolsHelp::Text(*Option, TEXT("name"))});
	});
	OnChanged.Broadcast();
}

void UDesignTools::HearExact(const FJsonObject& Reply)
{
	// An answer about an older selection or place is of no use.
	if (bExactOutdated || bAdjusting || DesignToolsHelp::Text(Reply, TEXT("id")) != ExactPart) return;
	const DesignToolsHelp::FValues& At = DesignToolsHelp::List(Reply, TEXT("at"));
	if (At.Num() != 3) return;
	FExactPlace& Place = ExactPlace.Emplace();
	Place.At = FVector(At[0]->AsNumber(), At[1]->AsNumber(), At[2]->AsNumber());
	Reply.TryGetNumberField(TEXT("heading"), Place.Heading);
	const TSharedPtr<FJsonObject>* Length = nullptr;
	if (Reply.TryGetObjectField(TEXT("length"), Length))
	{
		Place.Length = (*Length)->GetNumberField(TEXT("cm"));
		Place.MinLength = (*Length)->GetNumberField(TEXT("min"));
		Place.MaxLength = (*Length)->GetNumberField(TEXT("max"));
	}
	OnChanged.Broadcast();
}

// Words --------------------------------------------------------------------------------------

TArray<FHandCost> UDesignTools::HeldCost() const
{
	TArray<FHandCost> All = BlueprintCost;
	for (const FHandCost& One : LinesCost)
	{
		FHandCost* Same = All.FindByPredicate([&One](const FHandCost& Other) { return Other.Item == One.Item; });
		if (Same) Same->Amount += One.Amount;
		else All.Add(One);
	}
	return All;
}

FString UDesignTools::Title() const
{
	const int32 Parts = IsHolding() ? BlueprintParts : Selected.Num();
	const FString Count = FString::Printf(TEXT("%d %s"), Parts, Parts == 1 ? TEXT("part") : TEXT("parts"));
	const TCHAR* Locked = bLocked ? TEXT(", locked") : TEXT("");
	if (IsHolding())
	{
		const FString Name = Held().Name;
		return Parts == 0 ? FString::Printf(TEXT("Taking \"%s\"..."), *Name) : FString::Printf(TEXT("Placing \"%s\", %s%s"), *Name, *Count, Locked);
	}
	if (bCarrying) return FString::Printf(TEXT("%s %s%s"), bCopying ? TEXT("Copying") : TEXT("Moving"), *Count, Locked);
	return Selected.IsEmpty() ? FString(TEXT("Selecting")) : Count + TEXT(" selected");
}

FString UDesignTools::Hint() const
{
	using namespace DesignToolsHelp;
	if (IsHolding() || (bCarrying && !CarryProblem.IsEmpty())) return CarryProblem;
	if (!bCarrying && !Selected.IsEmpty() && !AsideIds.IsEmpty())
		return FString::Printf(TEXT("%d %s in front, hidden until you select something else"), AsideIds.Num(), AsideIds.Num() == 1 ? TEXT("part was") : TEXT("parts were"));
	FString Words;
	if (bCarrying)
		Words = WithKeys(INVTEXT("{0} puts them down, "), {EKeys::LeftMouseButton}) + TurnKeys() + WithKeys(INVTEXT(", {0} locks, "), {EKeys::H}) + NudgeKeys()
			+ WithKeys(INVTEXT(", {0} is finer, {1} puts them back"), {EKeys::LeftControl, EKeys::RightMouseButton});
	else if (Selected.IsEmpty())
		Words = WithKeys(INVTEXT("{0} selects a part or sweeps over several, {1} + {0} selects a box, {2} all of a kind, {3} everything, {4} for the panel, {5} or {6} goes back"),
			{EKeys::LeftMouseButton, EKeys::LeftShift, EKeys::G, Shortcuts::SelectAll, EKeys::Tab, EKeys::V, EKeys::RightMouseButton});
	else
		Words = WithKeys(INVTEXT("{0} moves, {1} copies, "), {EKeys::M, Shortcuts::Duplicate}) + TurnKeys() + TEXT(", ") + NudgeKeys()
			+ WithKeys(INVTEXT(", {0} removes, {1} looks at them, {2} + {3} adds or removes one, {4} for the panel, {5} clears"),
				{EKeys::Delete, EKeys::Home, EKeys::LeftControl, EKeys::LeftMouseButton, EKeys::Tab, EKeys::RightMouseButton});
	Words[0] = FChar::ToUpper(Words[0]);
	return Words;
}
