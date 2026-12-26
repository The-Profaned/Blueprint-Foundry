#include "BuildHands.h"

#include "Components/LineBatchComponent.h"
#include "DesignerPawn.h"
#include "DesignTools.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "PartSolids.h"
#include "PartView.h"
#include "PlaySettings.h"

namespace
{
/** In cm. The game's reach for building and dismantling. */
constexpr double Reach = 10000;
/** How far the game lets a player use things while hovering. Its distance on foot isn't in its data. */
constexpr double UseReach = 2000;
/** In seconds. From the game's files, but how fast a held arrow key repeats is a guess. */
constexpr float DismantleHold = 0.75f, SwitchHold = 0.2f, NudgeDelay = 0.4f, NudgeRepeat = 0.1f;
/** In cm. The width is the game's, and the lift keeps lines out of the floor. */
constexpr float GuideWidth = 30, GuideLift = 20;

TArray<TSharedPtr<FJsonValue>> ToJson(const FVector& V)
{
	return {MakeShared<FJsonValueNumber>(V.X), MakeShared<FJsonValueNumber>(V.Y), MakeShared<FJsonValueNumber>(V.Z)};
}

TSharedPtr<FJsonObject> ToJson(const FHandItem& Item)
{
	const TSharedPtr<FJsonObject> Json = MakeShared<FJsonObject>();
	const bool bPart = !Item.bSwatch && !Item.IsBlueprint();
	Json->SetStringField(TEXT("kind"), bPart ? TEXT("part") : Item.bSwatch ? TEXT("swatch") : TEXT("blueprint"));
	Json->SetStringField(bPart ? TEXT("typePath") : TEXT("id"), Item.Id);
	return Json;
}

FHandItem ToItem(const TSharedPtr<FJsonValue>& Value)
{
	const TSharedPtr<FJsonObject>* Json;
	FHandItem Item;
	if (!Value->TryGetObject(Json)) return Item;
	const FString Kind = (*Json)->GetStringField(TEXT("kind"));
	Item.bSwatch = Kind == TEXT("swatch");
	Item.Id = (*Json)->GetStringField(Kind == TEXT("part") ? TEXT("typePath") : TEXT("id"));
	Item.Look(**Json);
	return Item;
}

TArray<FString> Texts(const FJsonObject& Json, const TCHAR* Field)
{
	TArray<FString> Result;
	Json.TryGetStringArrayField(Field, Result);
	return Result;
}

const FKey Digits[] = {EKeys::One, EKeys::Two, EKeys::Three, EKeys::Four, EKeys::Five, EKeys::Six, EKeys::Seven, EKeys::Eight, EKeys::Nine, EKeys::Zero};
}

ADesignerPawn& UBuildHands::Pawn() const
{
	return *CastChecked<ADesignerPawn>(GetOwner());
}

void FHandItem::Look(const FJsonObject& Json)
{
	Json.TryGetStringField(TEXT("name"), Name);
	Json.TryGetStringField(TEXT("icon"), Icon);
	if (const TSharedPtr<FJsonObject>* It; Json.TryGetObjectField(TEXT("color"), It))
		Color = FLinearColor((*It)->GetNumberField(TEXT("r")), (*It)->GetNumberField(TEXT("g")), (*It)->GetNumberField(TEXT("b")));
}

TArray<FHandCost> FHandCost::Of(const FJsonObject& Reply, const TCHAR* Field)
{
	TArray<FHandCost> All;
	const TArray<TSharedPtr<FJsonValue>>* Cost;
	if (Reply.TryGetArrayField(Field, Cost))
		for (const TSharedPtr<FJsonValue>& Item : *Cost)
			All.Add({Item->AsObject()->GetStringField(TEXT("itemPath")), Item->AsObject()->GetIntegerField(TEXT("amount"))});
	return All;
}

void UBuildHands::Choose(const FHandItem& Item)
{
	Act(TEXT("choose"), [&](FJsonObject& Action) { Action.SetObjectField(TEXT("item"), ToJson(Item)); });
}

void UBuildHands::OpenMenu(const FString& Tab)
{
	StopHold();
	const FString Parts = TEXT("build"), Blueprints = TEXT("blueprints");
	bBlueprints = Tab == Blueprints;
	// The helper would close the menu, because these two are the same page to it.
	if (State.Mode == EHands::Menu && ((Tab == Parts && State.Tab == Blueprints) || (Tab == Blueprints && State.Tab == Parts))) State.Tab = Tab;
	else Act(TEXT("openMenu"), [&](FJsonObject& Action) { Action.SetStringField(TEXT("tab"), bBlueprints ? Parts : Tab); });
}

void UBuildHands::UseSlot(int32 Slot)
{
	// The tools for whole designs hold a saved blueprint, and empty these hands.
	if (State.Slots.IsValidIndex(Slot) && State.Slots[Slot].IsBlueprint()) return Pawn().GetTools().HoldBlueprint(FString(State.Slots[Slot].Id));
	Act(TEXT("hotbarUse"), [&](FJsonObject& Action) { Action.SetNumberField(TEXT("slot"), Slot); });
}

void UBuildHands::Assign(int32 Slot, const FHandItem& Item)
{
	Act(TEXT("hotbarAssign"), [&](FJsonObject& Action)
	{
		Action.SetNumberField(TEXT("slot"), Slot);
		if (!Item.IsEmpty()) Action.SetObjectField(TEXT("item"), ToJson(Item));
	});
}

void UBuildHands::CycleHotbar(int32 Rows)
{
	Act(TEXT("hotbarCycle"), [&](FJsonObject& Action) { Action.SetNumberField(TEXT("steps"), Rows); });
}

void UBuildHands::ChangeHotbar(const FString& Material)
{
	Act(TEXT("hotbarMaterial"), [&](FJsonObject& Action) { Action.SetStringField(TEXT("material"), Material); });
}

void UBuildHands::SetNewSwatch(const FString& Group, const FString& Swatch)
{
	Act(TEXT("newSwatch"), [&](FJsonObject& Action)
	{
		Action.SetStringField(TEXT("group"), Group);
		Action.SetStringField(TEXT("swatch"), Swatch);
	});
}

void UBuildHands::PutAway(const FHandItem& Blueprint, float DeltaSeconds)
{
	StopHold();
	State.bChoosingMode = false;
	ModeHeld = -1;
	if (State.Mode != EHands::Look && Waiting == 0) Act(TEXT("putAway"));

	const APlayerController* Player = Pawn().GetController<APlayerController>();
	if (Blueprint.IsEmpty())
	{
		State.bSwitching = bTakesNext = false;
		SwitchHeld = -1;
	}
	else Switch(*Player, DeltaSeconds);
	if (!Player->IsInputKeyDown(EKeys::LeftAlt) && !Player->IsInputKeyDown(EKeys::RightAlt)) return;
	for (int32 Slot = 0; Slot < UE_ARRAY_COUNT(Digits); ++Slot)
		if (!Blueprint.IsEmpty() && Player->WasInputKeyJustPressed(Digits[Slot])) Assign(Slot, Blueprint);
}

void UBuildHands::AskSimilar(const FString& Material)
{
	if (const FHandItem& Blueprint = Pawn().GetTools().Held(); !Blueprint.IsEmpty())
		return Pawn().Ask(TEXT("beside"), [&Blueprint](FJsonObject& Request) { Request.SetStringField(TEXT("path"), Blueprint.Id); });
	Pawn().Ask(TEXT("quick"), [&](FJsonObject& Request) { if (!Material.IsEmpty()) Request.SetStringField(TEXT("material"), Material); });
}

void UBuildHands::HearSimilar(const FJsonObject& Reply)
{
	// A saved blueprint was taken since.
	if (Pawn().GetTools().IsHolding()) return;
	State.Similar.Empty();
	for (const TSharedPtr<FJsonValue>& Group : Reply.GetArrayField(TEXT("groups")))
	{
		TArray<FSimilar>& Row = State.Similar.AddDefaulted_GetRef();
		for (const TSharedPtr<FJsonValue>& One : Group->AsArray())
			Row.Add({{One->AsObject()->GetStringField(TEXT("type")), State.Mode == EHands::Customize}, One->AsObject()->GetStringField(TEXT("name"))});
	}
	MaterialBefore.Empty();
	MaterialAfter.Empty();
	Reply.TryGetStringField(TEXT("previous"), MaterialBefore);
	Reply.TryGetStringField(TEXT("next"), MaterialAfter);
}

void UBuildHands::HearBeside(const FJsonObject& Reply)
{
	UDesignTools& Tools = Pawn().GetTools();
	FString Next;
	const bool bTakes = bTakesNext && Reply.TryGetStringField(TEXT("next"), Next);
	bTakesNext = false;
	// Another one may have been taken since.
	if (Reply.GetStringField(TEXT("path")) != Tools.Held().Id) return;
	MaterialBefore.Empty();
	MaterialAfter.Empty();
	State.Similar.Empty();
	TArray<FSimilar>& All = State.Similar.AddDefaulted_GetRef();
	for (const TSharedPtr<FJsonValue>& One : Reply.GetArrayField(TEXT("blueprints")))
	{
		FHandItem Item{One->AsObject()->GetStringField(TEXT("path"))};
		Item.Look(*One->AsObject());
		All.Add({Item, Item.Name});
	}
	if (bTakes) Tools.HoldBlueprint(Next);
}

/** A short press of E takes the next part of the same kind, or the next saved blueprint of the same subcategory. A long one shows all of them. */
void UBuildHands::Switch(const APlayerController& Player, float DeltaSeconds)
{
	UDesignTools& Tools = Pawn().GetTools();
	const bool bBlueprint = Tools.IsHolding();
	if (!bBlueprint && State.Mode != EHands::Build && State.Mode != EHands::Customize)
	{
		SwitchHeld = -1;
		State.bSwitching = false;
		return;
	}
	if (Player.WasInputKeyJustPressed(EKeys::E)) SwitchHeld = 0;
	else if (SwitchHeld >= 0) SwitchHeld += DeltaSeconds;
	else return;
	if (!Player.IsInputKeyDown(EKeys::E))
	{
		if (!State.bSwitching && bBlueprint)
		{
			bTakesNext = true;
			AskSimilar(FString());
		}
		else if (!State.bSwitching) Act(TEXT("quickSwitch"));
		else if (Pick.IsBlueprint()) Tools.HoldBlueprint(FString(Pick.Id));
		else if (!Pick.IsEmpty()) Choose(Pick);
		State.bSwitching = false;
		SwitchHeld = -1;
	}
	else if (SwitchHeld >= SwitchHold && !State.bSwitching)
	{
		State.bSwitching = true;
		State.Similar.Empty();
		Pick = {};
		AskSimilar(FString());
	}
	else if (State.bSwitching)
	{
		if (Player.WasInputKeyJustPressed(EKeys::LeftMouseButton) && !MaterialBefore.IsEmpty()) AskSimilar(MaterialBefore);
		if (Player.WasInputKeyJustPressed(EKeys::RightMouseButton) && !MaterialAfter.IsEmpty()) AskSimilar(MaterialAfter);
	}
}

void UBuildHands::Update(float DeltaSeconds)
{
	const APlayerController* Player = Pawn().GetController<APlayerController>();
	if (!Player) return;
	Point(*Player);
	if (State.Mode != EHands::Menu) ReadKeys(*Player, DeltaSeconds);
	if (Waiting == 0 && State.Mode != EHands::Look && State.Mode != EHands::Menu) Send(nullptr);
}

void UBuildHands::Point(const APlayerController& Player)
{
	FRotator View;
	Player.GetPlayerViewPoint(From, View);
	Ahead = View.Vector();
	// Only the left one, as in the game's key map.
	bFine = Player.IsInputKeyDown(EKeys::LeftControl);
	Aimed.Empty();
	Pointed.Reset();
	FHitResult Hit;
	if (!UPartSolids::Trace(*GetWorld(), Hit, From, From + Ahead * Reach)) return;
	Pointed = Hit.ImpactPoint;
	Normal = UPartSolids::Facing(*GetWorld(), Hit, Ahead);
	if (Hit.GetComponent() && Hit.GetComponent()->ComponentTags.Num() > 0) Aimed = Hit.GetComponent()->ComponentTags[0].ToString();
}

FString UBuildHands::InReach() const
{
	return Pointed && FVector::Dist(From, *Pointed) <= UseReach ? Aimed : FString();
}

bool UBuildHands::IsInReach(const FBox& Box) const
{
	// The designer around the blueprint only stops the player. The pointer goes through it, to build from outside.
	FHitResult Hit;
	return Box.IsValid && GetWorld()->LineTraceSingleByChannel(Hit, From, From + Ahead * UseReach, ECC_Pawn, FCollisionQueryParams(NAME_None, false, &Pawn()))
		&& Box.IsInsideOrOn(Hit.ImpactPoint) && (Aimed.IsEmpty() || Hit.Distance < FVector::Dist(From, *Pointed));
}

void UBuildHands::ReadKeys(const APlayerController& Player, float DeltaSeconds)
{
	const auto Pressed = [&Player](const FKey& Key) { return Player.WasInputKeyJustPressed(Key); };
	const auto Down = [&Player](const FKey& Key) { return Player.IsInputKeyDown(Key); };
	const bool bAlt = Down(EKeys::LeftAlt) || Down(EKeys::RightAlt);

	Switch(Player, DeltaSeconds);
	// The wheel has the mouse.
	if (State.bSwitching) return;
	if (Pressed(EKeys::Q)) return OpenMenu(TEXT("build"));
	if (Pressed(EKeys::X)) return OpenMenu(TEXT("customize"));
	if (Pressed(EKeys::F)) Act(TEXT("dismantle"));
	if (Pressed(EKeys::H)) Act(TEXT("toggleLock"));
	if (Pressed(EKeys::G)) Act(TEXT("toggleFilter"));
	if (Pressed(EKeys::MiddleMouseButton))
		Act(TEXT("sample"), [](FJsonObject& Action)
		{
			Action.SetBoolField(TEXT("settings"), FPlaySettings::Get().bSampleSettings);
			Action.SetBoolField(TEXT("colors"), FPlaySettings::Get().bSampleColors);
		});
	if (State.Mode != EHands::Look && (Pressed(EKeys::RightMouseButton) || Pressed(EKeys::Escape))) Cancel();
	for (int32 Slot = 0; Slot < UE_ARRAY_COUNT(Digits); ++Slot)
		if (Pressed(Digits[Slot])) bAlt ? Assign(Slot) : UseSlot(Slot);

	// R changes the mode when it is let go, unless it was held to choose from the list with the wheel.
	if (Pressed(EKeys::R)) ModeHeld = 0;
	else if (ModeHeld >= 0) ModeHeld += DeltaSeconds;
	State.bChoosingMode = ModeHeld >= ModeHold && (State.Mode == EHands::Build || State.Mode == EHands::Dismantle) && State.BuildModes.Num() > 1;
	const int32 Wheel = FMath::RoundToInt32(Player.GetInputAnalogKeyState(EKeys::MouseWheelAxis));
	const bool bTapped = ModeHeld >= 0 && ModeHeld < ModeHold && !Down(EKeys::R);
	// A hold that began on one part shouldn't end by taking a whole blueprint.
	if (bTapped || (State.bChoosingMode && Wheel != 0)) Held = 0;
	if (ModeHeld >= 0 && !Down(EKeys::R))
	{
		if (bTapped) Act(TEXT("nextBuildMode"));
		ModeHeld = -1;
		State.bChoosingMode = false;
	}

	// A fast wheel turns several notches in one frame.
	for (int32 Notch = 0; Notch < FMath::Abs(Wheel); ++Notch)
	{
		const int32 Step = FMath::Sign(Wheel);
		// Up goes to the one above in the list.
		Act(State.bChoosingMode ? TEXT("nextBuildMode") : TEXT("rotate"), [&](FJsonObject& Action) { Action.SetNumberField(TEXT("steps"), State.bChoosingMode ? -Step : Step); });
	}

	// A quick press can be over within the frame.
	const auto Now = [&](const FKey& Key) { return Down(Key) || Pressed(Key) ? 1 : 0; };
	const auto Axis = [&](const FKey& More, const FKey& Less) { return Now(More) - Now(Less); };
	const FVector Nudge(Axis(EKeys::Up, EKeys::Down), Axis(EKeys::Right, EKeys::Left), Axis(EKeys::PageUp, EKeys::PageDown));
	const bool bNew = Pressed(EKeys::Up) || Pressed(EKeys::Down) || Pressed(EKeys::Right) || Pressed(EKeys::Left) || Pressed(EKeys::PageUp) || Pressed(EKeys::PageDown);
	if (Nudge.IsZero() || !State.bLocked) NudgeHeld = 0;
	else
	{
		if (bNew) NudgeHeld = 0;
		else NudgeHeld += DeltaSeconds;
		if (bNew || NudgeHeld >= NudgeDelay)
		{
			if (!bNew) NudgeHeld -= NudgeRepeat;
			const double Step = bFine ? 50 : 100;
			Act(TEXT("nudge"), [&](FJsonObject& Action)
			{
				Action.SetNumberField(TEXT("forward"), Nudge.X * Step);
				Action.SetNumberField(TEXT("right"), Nudge.Y * Step);
				Action.SetNumberField(TEXT("up"), Nudge.Z * Step);
			});
		}
	}

	if (State.Mode == EHands::Dismantle) return Dismantle(Player, DeltaSeconds);
	State.HoldProgress = 0;
	// Holding the button while painting goes on to every part that is pointed at.
	if (State.Mode == EHands::Customize && Now(EKeys::LeftMouseButton) && !Aimed.IsEmpty() && Aimed != Painted)
	{
		Painted = Aimed;
		Act(TEXT("primary"));
	}
	if (!Down(EKeys::LeftMouseButton)) Painted.Empty();
	if (State.Mode != EHands::Build) return;
	if (Pressed(EKeys::LeftMouseButton)) Act(TEXT("primary"));
	if (FPlaySettings::Get().bOneClickBuild && Player.WasInputKeyJustReleased(EKeys::LeftMouseButton)) Act(TEXT("release"));
}

void UBuildHands::StopHold()
{
	bSpent = true;
	Held = State.HoldProgress = 0;
}

void UBuildHands::Dismantle(const APlayerController& Player, float DeltaSeconds)
{
	const bool bDown = Player.IsInputKeyDown(EKeys::LeftMouseButton), bPressed = Player.WasInputKeyJustPressed(EKeys::LeftMouseButton);
	if (!bDown || bPressed)
	{
		Held = 0;
		bSpent = false;
	}
	if ((bDown || bPressed) && !bSpent)
	{
		Held = (Aimed.IsEmpty() || bSkips) && State.Marked.IsEmpty() ? 0 : Held + DeltaSeconds;
		if (Held >= DismantleHold)
		{
			Act(TEXT("primary"));
			Held = 0;
			bSpent = true;
		}
	}
	State.HoldProgress = Held / DismantleHold;
}

void UBuildHands::Act(const TCHAR* Type, TFunctionRef<void(FJsonObject&)> Fill)
{
	// These put something else in the hands. A hold that ends before the answer would click with that.
	static const TSet<FString> Changes = {TEXT("cancel"), TEXT("choose"), TEXT("dismantle"), TEXT("hotbarUse"), TEXT("sample")};
	if (Changes.Contains(Type)) StopHold();
	const TSharedPtr<FJsonObject> Action = MakeShared<FJsonObject>();
	Action->SetStringField(TEXT("type"), Type);
	Fill(*Action);
	Send(Action);
}

void UBuildHands::Send(const TSharedPtr<FJsonObject>& Action)
{
	if (!Pawn().HasBlueprint()) return;
	++Waiting;
	Pawn().Ask(TEXT("hands"), [&](FJsonObject& Request)
	{
		if (Action)
		{
			Request.SetObjectField(TEXT("action"), Action);
			Request.SetArrayField(TEXT("feet"), Pawn().GetParts().GhostFeet());
		}
		const TSharedPtr<FJsonObject> Aim = MakeShared<FJsonObject>();
		Aim->SetArrayField(TEXT("origin"), ToJson(From));
		Aim->SetArrayField(TEXT("direction"), ToJson(Ahead));
		if (Pointed)
		{
			Aim->SetArrayField(TEXT("point"), ToJson(*Pointed));
			Aim->SetArrayField(TEXT("normal"), ToJson(Normal));
		}
		const FPlaySettings& Play = FPlaySettings::Get();
		Aim->SetBoolField(TEXT("apart"), Play.bClearanceSeparation);
		Aim->SetBoolField(TEXT("freeTilt"), !Play.bTiltWithControl);
		if (Play.HologramFacing) Aim->SetStringField(TEXT("facing"), Play.HologramFacing == 1 ? TEXT("spawn") : TEXT("always"));
		Aim->SetNumberField(TEXT("offset"), Play.HologramOffset);
		if (!Aimed.IsEmpty()) Aim->SetStringField(TEXT("part"), Aimed);
		Aim->SetNumberField(TEXT("heading"), Ahead.Rotation().Yaw);
		Aim->SetBoolField(TEXT("fine"), bFine);
		// A finished hold takes the parts away, also while Ctrl is still down.
		Aim->SetBoolField(TEXT("multi"), bFine && Held < DismantleHold);
		Request.SetObjectField(TEXT("aim"), Aim);
	});
}

void UBuildHands::Hear(const FJsonObject& Reply)
{
	Waiting = FMath::Max(0, Waiting - 1);
	UPartView& Parts = Pawn().GetParts();
	const TSharedPtr<FJsonObject>* Change;
	// An ordinary `changed` answer, for everything that listens to those.
	if (Reply.TryGetObjectField(TEXT("change"), Change)) Pawn().Take(**Change);

	const FString Mode = Reply.GetStringField(TEXT("mode"));
	State.Mode = Mode == TEXT("menu") ? EHands::Menu : Mode == TEXT("build") ? EHands::Build : Mode == TEXT("dismantle") ? EHands::Dismantle : Mode == TEXT("customize") ? EHands::Customize : EHands::Look;
	if (State.Mode != EHands::Dismantle) StopHold();
	State.Tab = State.Name = State.Hint = State.OnlyType = FString();
	Reply.TryGetStringField(TEXT("tab"), State.Tab);
	if (bBlueprints && State.Tab == TEXT("build")) State.Tab = TEXT("blueprints");
	// Until the last answer, the menu may still be about to open.
	if (State.Mode != EHands::Menu && Waiting == 0) bBlueprints = false;
	State.NewSwatches.Empty();
	if (const TSharedPtr<FJsonObject>* Swatches; Reply.TryGetObjectField(TEXT("newSwatches"), Swatches))
		for (const auto& [Group, Swatch] : (*Swatches)->Values) State.NewSwatches.Add(FString(*Group), Swatch->AsString());
	Reply.TryGetStringField(TEXT("name"), State.Name);
	Reply.TryGetStringField(TEXT("hint"), State.Hint);
	Reply.TryGetStringField(TEXT("onlyType"), State.OnlyType);
	State.InHand = {};
	State.InHand.bSwatch = Reply.TryGetStringField(TEXT("swatch"), State.InHand.Id);
	if (!State.InHand.bSwatch) Reply.TryGetStringField(TEXT("type"), State.InHand.Id);
	State.bLocked = Reply.GetBoolField(TEXT("locked"));
	State.bStarted = Reply.GetBoolField(TEXT("started"));
	State.Length = 0;
	Reply.TryGetNumberField(TEXT("length"), State.Length);
	State.Lines = State.MostLines = 0;
	if (const TSharedPtr<FJsonObject>* Pole; Reply.TryGetObjectField(TEXT("pole"), Pole))
	{
		State.Lines = (*Pole)->GetIntegerField(TEXT("used"));
		State.MostLines = (*Pole)->GetIntegerField(TEXT("most"));
		const TArray<TSharedPtr<FJsonValue>>& At = (*Pole)->GetArrayField(TEXT("at"));
		State.Connector = FVector(At[0]->AsNumber(), At[1]->AsNumber(), At[2]->AsNumber());
	}
	State.BuildModes = Texts(Reply, TEXT("buildModes"));
	State.BuildMode = Reply.GetIntegerField(TEXT("buildMode"));
	State.Marked = TSet<FString>(Texts(Reply, TEXT("marked")));
	bSkips = Reply.HasField(TEXT("skips"));
	State.bTakesBlueprint = Reply.HasField(TEXT("takesBlueprint"));
	State.Issues = Texts(Reply, TEXT("issues"));
	const FString Look = Reply.GetStringField(TEXT("state"));
	State.Hologram = Look == TEXT("blocked") ? EHologram::Blocked : Look == TEXT("warning") ? EHologram::Warning : EHologram::Valid;
	State.Hotbar = Reply.GetIntegerField(TEXT("hotbar"));
	State.Slots.Empty();
	for (const TSharedPtr<FJsonValue>& Slot : Reply.GetArrayField(TEXT("slots"))) State.Slots.Add(ToItem(Slot));
	State.Cost = FHandCost::Of(Reply);
	Reply.TryGetStringField(TEXT("message"), Pawn().Message);

	const TArray<TSharedPtr<FJsonValue>>& Ghosts = Reply.GetArrayField(TEXT("ghosts"));
	State.Holograms = Ghosts.Num();
	State.Place.Empty();
	if (!Ghosts.IsEmpty())
	{
		const TArray<TSharedPtr<FJsonValue>>& At = Ghosts[0]->AsObject()->GetArrayField(TEXT("at"));
		const auto N = [&At](int32 I) { return At[I]->AsNumber(); };
		State.Place = FString::Printf(TEXT("%.1f %.1f %.1f %.1f"), N(0), N(1), N(2), FQuat(N(3), N(4), N(5), N(6)).Rotator().Yaw);
	}
	const TArray<TSharedPtr<FJsonValue>>& Boxes = Reply.GetArrayField(TEXT("clearance"));
	State.Boxes = Boxes.Num();
	State.RedBoxes = 0;
	for (const TSharedPtr<FJsonValue>& Box : Boxes) State.RedBoxes += Box->AsObject()->GetBoolField(TEXT("blocks"));
	Parts.LearnShapes(Reply);
	// What is being carried has its own, and those stay when only the hotbar changes.
	if (!Pawn().GetTools().IsCarrying()) Parts.ShowGhosts(Reply, true);
	ShowGuides(Reply);
	TSet<FString> Lit(Texts(Reply, TEXT("along")));
	if (State.Mode == EHands::Dismantle && !Aimed.IsEmpty() && !bSkips) Lit.Add(Aimed);
	Parts.Highlight(Lit);
	// The middle click picked a whole placed blueprint. These hands are empty by now.
	if (FString Path; Reply.TryGetStringField(TEXT("blueprint"), Path)) Pawn().GetTools().HoldBlueprint(Path);
}

void UBuildHands::ShowGuides(const FJsonObject& Reply)
{
	const TArray<TSharedPtr<FJsonValue>>& Lines = Reply.GetArrayField(TEXT("guides"));
	State.Guides = Lines.Num();
	if (!Guides)
	{
		if (Lines.IsEmpty()) return;
		Guides = NewObject<ULineBatchComponent>(GetOwner());
		Guides->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Guides->RegisterComponent();
	}
	Guides->Flush();
	for (const TSharedPtr<FJsonValue>& One : Lines)
	{
		const FString Kind = One->AsObject()->GetStringField(TEXT("kind"));
		// The game's own colors for connections. The one for middles is the hologram's, a guess.
		const FColor Color = Kind == TEXT("input") ? FColor(128, 20, 10) : Kind == TEXT("output") ? FColor(10, 128, 20) : FColor(0, 212, 255);
		const TArray<TSharedPtr<FJsonValue>>& At = One->AsObject()->GetArrayField(TEXT("line"));
		const auto End = [&At](int32 I) { return FVector(At[I]->AsNumber(), At[I + 1]->AsNumber(), At[I + 2]->AsNumber() + GuideLift); };
		Guides->DrawLine(End(0), End(3), Color, SDPG_World, GuideWidth, 0);
	}
}
