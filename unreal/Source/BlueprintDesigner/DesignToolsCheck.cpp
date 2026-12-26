#include "DesignTools.h"

#include "Components/PrimitiveComponent.h"
#include "Components/StaticMeshComponent.h"
#include "DesignPanelCheck.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "InputCoreTypes.h"
#include "Misc/FileHelper.h"
#include "PartView.h"
#include "PlaySettings.h"
#include "ProceduralMeshComponent.h"
#include "Widgets/SWidget.h"

DEFINE_LOG_CATEGORY_STATIC(LogDesignerToolsCheck, Log, All);

namespace DesignToolsCheckHelp
{
static FBox BoxOf(const FShownPart& Part)
{
	FBox Box(ForceInit);
	if (Part.Shape) Box += Part.Shape->Bounds.GetBox();
	for (const UStaticMeshComponent* Piece : Part.Pieces) Box += Piece->Bounds.GetBox();
	return Box;
}

static FBox DesignBox(const UPartView& View)
{
	FBox Box(ForceInit);
	for (const TPair<FString, FShownPart>& Part : View.All()) Box += BoxOf(Part.Value);
	return Box;
}

static FBox HologramBox(const UPartView& View)
{
	FBox Box(ForceInit);
	for (const FShownPart& Part : View.Holograms()) Box += BoxOf(Part);
	return Box;
}

/** Where every part is, and whether it can be seen and pointed at. The same text means that nothing changed. */
static FString Describe(const UPartView& View)
{
	TArray<FString> Lines;
	for (const TPair<FString, FShownPart>& Part : View.All())
	{
		FString& Text = Lines.Add_GetRef(Part.Key);
		const auto Add = [&Text](const UPrimitiveComponent* Component)
		{
			if (Component) Text += FString::Printf(TEXT(" %d %d %s"), Component->GetVisibleFlag() ? 1 : 0, static_cast<int32>(Component->GetCollisionEnabled()), *Component->GetComponentTransform().ToString());
		};
		Add(Part.Value.Shape);
		for (const UStaticMeshComponent* Piece : Part.Value.Pieces) Add(Piece);
	}
	// Parts that went and came back are in another order.
	Lines.Sort();
	return FString::Join(Lines, TEXT("\n"));
}

/** A copy that was saved beside its original, before anything was changed for good, has the same bytes. */
static bool IsSavedWhole(const FString& Path)
{
	TArray<uint8> Copy, Original;
	return Path.EndsWith(TEXT(" (edited).sbp")) && FFileHelper::LoadFileToArray(Copy, *Path)
		&& FFileHelper::LoadFileToArray(Original, *Path.Replace(TEXT(" (edited).sbp"), TEXT(".sbp"))) && Copy == Original;
}

/** The first of the panel's tools for exactly one part. */
constexpr int32 ExactTools = 5;

static bool IsSame(const FExactPlace& A, const FExactPlace& B)
{
	return A.At.Equals(B.At, 0.1) && FMath::Abs(FMath::FindDeltaAngleDegrees(A.Heading, B.Heading)) < 0.01
		&& A.Length.IsSet() == B.Length.IsSet() && FMath::Abs(A.Length.Get(0) - B.Length.Get(0)) < 0.1;
}
}

/** Looks at all of the box from outside it, until CheckPose is reset. */
void UDesignTools::CheckLookAt(const FBox& Box)
{
	const APlayerController& Player = *GetWorld()->GetFirstPlayerController();
	FVector Eye;
	FRotator View;
	Player.GetPlayerViewPoint(Eye, View);
	const FVector Camera = Eye - GetOwner()->GetActorLocation();
	// The room has a post in each corner, so this looks in through the middle of a side.
	const FVector Away = FVector(-0.8, Box.GetCenter().Y > 0 ? -0.3 : 0.3, 0.45).GetSafeNormal() * FMath::Max(600.0, Box.GetExtent().Size() * 2.2);
	CheckPose = FTransform(FQuat((-Away).Rotation()), Box.GetCenter() + Away - Camera);
}

bool UDesignTools::CheckSeesSelected() const
{
	const TArray<FVector> Points = SightPoints();
	FVector Eye;
	FRotator View;
	GetWorld()->GetFirstPlayerController()->GetPlayerViewPoint(Eye, View);
	return !Points.IsEmpty() && ((Points[0] - Eye).GetSafeNormal() | View.Vector()) > 0.999 && SeenFrom(Eye, Points) > 0.45;
}

bool UDesignTools::CheckPanelTool(int32 Which)
{
	CheckClicks.Empty();
	CheckPlace.Reset();
	bCheckMayRefuse = false;
	using EKind = FCheckClick::EKind;
	const auto Press = [this](EKind Kind, const FString& Text, const FString& Typed = FString())
	{
		FCheckClick& Next = CheckClicks.AddDefaulted_GetRef();
		Next.Kind = Kind;
		Next.Text = Text;
		Next.Typed = Typed;
	};
	const auto Metres = [](double Cm) { return FString::Printf(TEXT("%.3f"), Cm / 100); };
	switch (Which)
	{
	case 0:
		CheckPicture = TEXT("10-mirrored");
		Press(EKind::Button, TEXT("Mirror"));
		return true;
	case 1:
		// Upwards is where most samples have room for a copy.
		CheckPicture = TEXT("11-repeated");
		Press(EKind::Menu, TEXT("+X"));
		Press(EKind::Option, TEXT("Up"));
		Press(EKind::Button, TEXT("Repeat"));
		bCheckMayRefuse = true;
		return true;
	case 2:
		CheckPicture = TEXT("12-moved-by");
		Press(EKind::Field, TEXT("X (m)"), TEXT("4"));
		Press(EKind::Button, TEXT("Move"));
		return true;
	case 3:
		CheckPicture = TEXT("13-recipe");
		if (RecipeList.IsEmpty()) return true;
		for (const FRecipeOption& Option : RecipeList[0].Options)
		{
			if (Option.Path == RecipeList[0].Recipe) continue;
			Press(EKind::Field, RecipeList[0].Name);
			Press(EKind::Option, Option.Name);
			break;
		}
		return true;
	case 4:
		CheckPicture = TEXT("14-tier");
		if (TierList.IsEmpty()) return true;
		for (const int32 Mark : TierList[0].Marks)
		{
			if (Mark == TierList[0].Mark) continue;
			Press(EKind::Field, TierList[0].Name);
			Press(EKind::Option, FString::Printf(TEXT("Mk.%d"), Mark));
			break;
		}
		bCheckMayRefuse = true;
		return true;
	case DesignToolsCheckHelp::ExactTools:
		// Without the fields, the next step waits for this one until it gives up.
		CheckPicture = TEXT("16-placed");
		CheckPlace = ExactPlace;
		if (CheckPlace) CheckX = CheckPlace->At.X += 100;
		CheckPart = ExactPart;
		Press(EKind::Field, TEXT("Position X (m)"), Metres(CheckX));
		return true;
	case DesignToolsCheckHelp::ExactTools + 1:
		// The field was left as it was after Enter and undo, which must not move the part again.
		ShowCursor(false);
		return true;
	case DesignToolsCheckHelp::ExactTools + 2:
		for (const TPair<FString, FShownPart>& Part : Host->PartsOnScreen().All())
		{
			// One that the same number moves. A stop is refused without its elevator.
			const FString Type = Types.FindRef(Part.Key);
			if (Part.Key == CheckPart || IsPowerLine(Type) || Type.Contains(TEXT("Build_ElevatorFloorStop")) || !Part.Value.Shape) continue;
			if (FMath::Abs(Part.Value.Shape->GetComponentLocation().X - CheckX) < 10) continue;
			Select({Part.Key});
			break;
		}
		return true;
	case DesignToolsCheckHelp::ExactTools + 3:
	case DesignToolsCheckHelp::ExactTools + 5:
		CheckPicture = Which == DesignToolsCheckHelp::ExactTools + 3 ? TEXT("16-placed-another") : TEXT("16-placed-again");
		CheckPlace = ExactPlace;
		if (CheckPlace) CheckPlace->At.X = CheckX;
		Press(EKind::Field, TEXT("Position X (m)"), Metres(CheckX));
		CheckClicks.Last().bLeave = true;
		return true;
	case DesignToolsCheckHelp::ExactTools + 4:
		ShowPart(CheckPart);
		return true;
	case DesignToolsCheckHelp::ExactTools + 6:
		CheckPicture = TEXT("17-turned");
		CheckPlace = ExactPlace;
		if (CheckPlace) CheckPlace->Heading = FMath::RoundToDouble(FRotator::NormalizeAxis(CheckPlace->Heading + 90));
		Press(EKind::Field, TEXT("Heading (degrees)"), FString::Printf(TEXT("%.0f"), CheckPlace ? CheckPlace->Heading : 0));
		return true;
	case DesignToolsCheckHelp::ExactTools + 7:
		CheckPicture = TEXT("18-lengthened");
		if (!ExactPlace || !ExactPlace->Length) return true;
		CheckPlace = ExactPlace;
		CheckPlace->Length = *ExactPlace->Length + (*ExactPlace->Length < ExactPlace->MaxLength ? 100 : -100);
		Press(EKind::Field, TEXT("Length (m)"), Metres(*CheckPlace->Length));
		return true;
	default:
		return false;
	}
}

/**
 * One frame of playing through these tools with key presses, for -Check=<folder>: selects everything,
 * moves it, picks up a copy and puts it back, and does the same with a machine on a power line. Then it
 * clicks its way through the panel: mirror, repeat, move by, a recipe and a tier. At last it jumps to one
 * part, a beam if there is one, saves while the parts in front of it are hidden, and types where it should
 * be, also the same number twice. Each change is undone, so the design ends as it was. Returns true at the
 * end.
 */
bool UDesignTools::PlayThrough(float DeltaSeconds, TFunctionRef<void(const FKey&, EInputEvent)> Key, TFunctionRef<void(const TCHAR*)> Picture)
{
	enum EStep
	{
		Open, SelectEverything, LetGoOfControl, SeeSelected, PictureSelected, MoveUp, UndoMove, PickUpCopy, LetGoAgain, LiftCopy, SeeCopy, PictureCopy,
		CopyPutBack, FindMachines, PickUpMachine, FollowMachine, LiftMachine, SeeMachine, PictureMachine, MachinePutBack, SelectAgain,
		OpenPanel, PanelOpen, NextTool, FindClick, DoClick, TypeText, HearTool, PictureTool, ToolUndone,
		Jump, SeePart, StillThere, SaveHidden, CompareSaved, WalkBack, SeeAgain, Clear, Close, Closed, Failed
	};
	const auto Tap = [&Key](const FKey& Which)
	{
		Key(Which, IE_Pressed);
		Key(Which, IE_Released);
	};
	const auto Go = [this](int32 Step)
	{
		CheckStep = Step;
		CheckTime = 0;
		return false;
	};
	const auto Next = [this, &Go] { return Go(CheckStep + 1); };
	const auto Fail = [&Go](const FString& Why)
	{
		UE_LOG(LogDesignerToolsCheck, Error, TEXT("%s"), *Why);
		return Go(Failed);
	};
	const UPartView& View = Host->PartsOnScreen();
	/** Nothing is left of the hologram, and every part is as it was before. */
	const auto IsAsBefore = [this, &View] { return View.Holograms().IsEmpty() && DesignToolsCheckHelp::Describe(View) == CheckBefore; };
	const auto IsShown = [this] { return bCarrying && bShown && Asked && !bCarryAsked && Asked->Nudge == Aim.Nudge; };
	/** Lifts what is carried above the design with one key press each frame. It holds still from the first one, so the camera may move. */
	const auto IsLifted = [this, &Tap, &View]
	{
		if (Aim.Nudge.Z > DesignToolsCheckHelp::DesignBox(View).GetSize().Z + 200) return true;
		Tap(EKeys::PageUp);
		return false;
	};

	if (CheckPose)
	{
		GetOwner()->SetActorLocation(CheckPose->GetLocation());
		GetWorld()->GetFirstPlayerController()->SetControlRotation(CheckPose->Rotator());
	}
	CheckTime += DeltaSeconds;
	const bool bAtOnce = (CheckStep == FindClick || CheckStep == DoClick) && !CheckClicks.IsEmpty() && CheckClicks[0].Kind == FCheckClick::EKind::Option;
	// Lets the keys of the step before arrive.
	if (CheckTime < 0.5f && !bAtOnce) return false;
	if (CheckTime > 20 && CheckStep != Failed)
		return Fail(FString::Printf(TEXT("Step %d of the design tools never ended. Next click: %s. %s"), CheckStep, CheckClicks.IsEmpty() ? TEXT("none") : *CheckClicks[0].Text, *ReportText));
	switch (CheckStep)
	{
	case Open:
		CheckStart = FTransform(GetWorld()->GetFirstPlayerController()->GetControlRotation(), GetOwner()->GetActorLocation());
		Tap(EKeys::V);
		return Next();
	case SelectEverything:
		if (!bSelecting) return false;
		Key(EKeys::LeftControl, IE_Pressed);
		Tap(Shortcuts::SelectAll);
		return Next();
	case LetGoOfControl:
		Key(EKeys::LeftControl, IE_Released);
		return Next();
	case SeeSelected:
		if (Selected.Num() != Types.Num() || bOutdated || KindList.IsEmpty()) return false;
		CheckLookAt(DesignToolsCheckHelp::DesignBox(View));
		return Next();
	case PictureSelected:
		if (CheckTime < 2) return false;
		Picture(TEXT("6-selected"));
		return Next();
	case MoveUp:
		// Back to where the crosshair is on something.
		CheckPose = CheckStart;
		Tap(EKeys::PageUp);
		return Next();
	case UndoMove:
		if (!ReportText.StartsWith(TEXT("Moved"))) return false;
		Key(EKeys::LeftControl, IE_Pressed);
		Tap(Shortcuts::Undo);
		return Next();
	case PickUpCopy:
		if (!ReportText.IsEmpty()) return false;
		CheckBefore = DesignToolsCheckHelp::Describe(View);
		Tap(Shortcuts::Duplicate);
		return Next();
	case LetGoAgain:
		Key(EKeys::LeftControl, IE_Released);
		return Next();
	case LiftCopy:
		if (CheckTime < 1 || !bCarrying || !bShown || !IsLifted()) return false;
		return Next();
	case SeeCopy:
		if (!IsShown()) return false;
		CheckLookAt(DesignToolsCheckHelp::HologramBox(View));
		return Next();
	case PictureCopy:
		if (CheckTime < 2) return false;
		Picture(TEXT("7-copying"));
		Tap(EKeys::RightMouseButton);
		return Next();
	case CopyPutBack:
		if (bCarrying) return false;
		if (!IsAsBefore()) return Fail(TEXT("Putting back a copy left something changed"));
		CheckPose = CheckStart;
		return Next();
	case FindMachines:
	{
		if (bOutdated || Host->IsHelperBusy()) return false;
		TArray<FBox> Lines;
		for (const TPair<FString, FShownPart>& Part : View.All())
			if (IsPowerLine(Types.FindRef(Part.Key))) Lines.Add(DesignToolsCheckHelp::BoxOf(Part.Value).ExpandBy(10));
		if (Lines.IsEmpty())
		{
			UE_LOG(LogDesignerToolsCheck, Display, TEXT("No power lines to follow a machine"));
			return Go(OpenPanel);
		}
		// Unreal doesn't know what a power line is joined to, so this tries the parts that one touches. Machines
		// with recipes come first, then one part of each kind, then a second one of each.
		TArray<TPair<int32, FString>> Ranked;
		TMap<FString, int32> Seen;
		for (const TPair<FString, FShownPart>& Part : View.All())
		{
			const FString Type = Types.FindRef(Part.Key);
			const FBox Box = DesignToolsCheckHelp::BoxOf(Part.Value);
			if (IsPowerLine(Type) || !Lines.ContainsByPredicate([&Box](const FBox& Line) { return Line.Intersect(Box); })) continue;
			const bool bMachine = RecipeList.ContainsByPredicate([&Type](const FRecipeChoice& Choice) { return Choice.Machine == Type; });
			Ranked.Emplace(bMachine ? 0 : ++Seen.FindOrAdd(Type), Part.Key);
		}
		Ranked.StableSort([](const TPair<int32, FString>& A, const TPair<int32, FString>& B) { return A.Key < B.Key; });
		for (const TPair<int32, FString>& Part : Ranked) CheckMachines.Add(Part.Value);
		return Next();
	}
	case PickUpMachine:
		if (bCarrying) return false;
		if (CheckMachines.IsEmpty()) return Fail(TEXT("No power line followed the part it is joined to"));
		Select({CheckMachines[0]});
		CheckMachines.RemoveAt(0);
		CheckBefore = DesignToolsCheckHelp::Describe(View);
		Tap(EKeys::M);
		return Next();
	case FollowMachine:
	{
		if (!IsShown()) return false;
		const bool bFollowed = Carried.Shapes.ContainsByPredicate([this](const FHidden& Was)
		{
			const UPrimitiveComponent* Component = Was.Component.Get();
			return Component && Component->ComponentTags.ContainsByPredicate([this](const FName& Tag) { return IsPowerLine(Types.FindRef(Tag.ToString())); });
		});
		if (bFollowed) return Next();
		Tap(EKeys::RightMouseButton);
		return Go(PickUpMachine);
	}
	case LiftMachine:
		if (!IsLifted()) return false;
		return Next();
	case SeeMachine:
		if (!IsShown()) return false;
		CheckLookAt(DesignToolsCheckHelp::HologramBox(View));
		return Next();
	case PictureMachine:
		if (CheckTime < 2) return false;
		if (KindList.Num() != 1 || KindList[0].Count != 1) return Fail(TEXT("The panel doesn't list just the part being moved"));
		Picture(TEXT("8-moving"));
		Tap(EKeys::RightMouseButton);
		return Next();
	case MachinePutBack:
		if (bCarrying) return false;
		if (!IsAsBefore()) return Fail(TEXT("Putting back a machine left something changed"));
		Picture(TEXT("9-put-back"));
		return Next();
	case SelectAgain:
		CheckPose = CheckStart;
		SelectAll();
		return Next();
	case OpenPanel:
		Tap(EKeys::Tab);
		return Next();
	case PanelOpen:
		if (!bCursorShown) return false;
		return Next();
	case NextTool:
		if (bOutdated || bExactOutdated || Host->IsHelperBusy()) return false;
		if (!ReportText.IsEmpty()) return Fail(TEXT("Something changed without being asked to: ") + ReportText);
		if (!bCursorShown)
		{
			// The tool before left the panel.
			Tap(EKeys::Tab);
			return Go(NextTool);
		}
		if (CheckTool == DesignToolsCheckHelp::ExactTools && Selected.Num() != 1) return Go(Jump);
		if (!CheckPanelTool(CheckTool++))
		{
			CheckPose = CheckStart;
			Tap(EKeys::Tab);
			return Go(WalkBack);
		}
		if (CheckClicks.IsEmpty()) return false;
		CheckBefore = DesignToolsCheckHelp::Describe(View);
		// Whatever is said from here on is about this tool.
		NoteList.Empty();
		return Next();
	case FindClick:
	{
		// The suggested spacing has to be in its field first.
		if (CheckClicks[0].Text == TEXT("Repeat") && Spacing <= 0) return false;
		const FString& Text = CheckClicks[0].Text;
		const FCheckClick::EKind Kind = CheckClicks[0].Kind;
		const TSharedPtr<SWidget> Widget = Kind == FCheckClick::EKind::Field ? DesignPanelCheck::FindField(Text)
			: Kind == FCheckClick::EKind::Menu ? DesignPanelCheck::FindMenu(Text) : DesignPanelCheck::FindButton(Text);
		if (!Widget) return false;
		DesignPanelCheck::ScrollTo(Widget.ToSharedRef());
		CheckWidget = Widget;
		return Next();
	}
	case DoClick:
	{
		// The panel may have filled its lists again since.
		const TSharedPtr<SWidget> Widget = CheckWidget.Pin();
		if (!Widget) return Go(FindClick);
		if (!DesignPanelCheck::Click(*Widget))
		{
			if (CheckTime < 3) return false;
			return Fail(FString::Printf(TEXT("The pointer doesn't reach \"%s\" in the panel"), *CheckClicks[0].Text));
		}
		if (bAtOnce) UE_LOG(LogDesignerToolsCheck, Display, TEXT("Chose %s %.2f seconds after opening its menu"), *CheckClicks[0].Text, GetWorld()->GetTimeSeconds() - CheckClicked);
		CheckClicked = GetWorld()->GetTimeSeconds();
		if (!CheckClicks[0].Typed.IsEmpty()) return Next();
		CheckClicks.RemoveAt(0);
		return Go(CheckClicks.IsEmpty() ? HearTool : FindClick);
	}
	case TypeText:
		DesignPanelCheck::Type(CheckClicks[0].Typed, CheckClicks[0].bLeave ? EKeys::Tab : EKeys::Enter);
		CheckClicks.RemoveAt(0);
		return Go(CheckClicks.IsEmpty() ? HearTool : FindClick);
	case HearTool:
		if (ReportText.IsEmpty() && NoteList.IsEmpty()) return false;
		if (ReportText.IsEmpty() && bCanMirrorRest)
		{
			// Some parts have no mirror image. The panel offers to go on without them.
			NoteList.Empty();
			CheckClicks.AddDefaulted_GetRef().Text = TEXT("Mirror without them");
			return Go(FindClick);
		}
		if (ReportText.IsEmpty() && !bCheckMayRefuse) return Fail(FString::Printf(TEXT("%s was refused: %s"), *CheckPicture, *NoteList[0].Message));
		UE_LOG(LogDesignerToolsCheck, Display, TEXT("%s: %s"), *CheckPicture, ReportText.IsEmpty() ? *NoteList[0].Message : *ReportText);
		// A single part was brought into view already.
		if (!CheckPlace) CheckLookAt(DesignToolsCheckHelp::DesignBox(View));
		return Next();
	case PictureTool:
		if (CheckTime < 1.5f || bExactOutdated || Host->IsHelperBusy()) return false;
		if (CheckPlace && !(ExactPlace && DesignToolsCheckHelp::IsSame(*ExactPlace, *CheckPlace)))
			return Fail(CheckPicture + TEXT(" didn't put the part where the field says"));
		Picture(*CheckPicture);
		if (!ReportText.IsEmpty())
		{
			Key(EKeys::LeftControl, IE_Pressed);
			Tap(Shortcuts::Undo);
		}
		return Next();
	case ToolUndone:
		if (!ReportText.IsEmpty()) return false;
		Key(EKeys::LeftControl, IE_Released);
		if (!IsAsBefore()) return Fail(CheckPicture + TEXT(" left something changed after undoing it"));
		return Go(NextTool);
	case Jump:
	{
		FString Found;
		for (const TPair<FString, FString>& Part : Types)
		{
			const bool bBeam = Part.Value.Contains(TEXT("/Build_Beam_")) && !Part.Value.Contains(TEXT("Connector"));
			if (bBeam || (Found.IsEmpty() && !IsPowerLine(Part.Value))) Found = Part.Key;
			if (bBeam) break;
		}
		CheckPose.Reset();
		// How long a jump takes depends on what is around the part, so this tries some all over the design.
		TArray<FString> Ids;
		Types.GetKeys(Ids);
		double Slowest = 0;
		FString SlowestPart;
		const int32 Apart = FMath::Max(1, Ids.Num() / 12);
		for (int32 I = 0; I < Ids.Num(); I += Apart)
		{
			const double Began = FPlatformTime::Seconds();
			ShowPart(Ids[I]);
			const double Took = FPlatformTime::Seconds() - Began;
			if (Took <= Slowest) continue;
			Slowest = Took;
			SlowestPart = Types.FindRef(Ids[I]);
		}
		UE_LOG(LogDesignerToolsCheck, Display, TEXT("The slowest of %d jumps took %.0f ms, to %s"), FMath::DivideAndRoundUp(Ids.Num(), Apart), Slowest * 1000, *SlowestPart);
		const double Began = FPlatformTime::Seconds();
		if (!ShowPart(Found)) return Fail(TEXT("There is no part to jump to"));
		UE_LOG(LogDesignerToolsCheck, Display, TEXT("The jump to %s took %.0f ms"), *Types.FindRef(Found), (FPlatformTime::Seconds() - Began) * 1000);
		CheckStood = GetOwner()->GetActorLocation();
		return Next();
	}
	case SeePart:
		if (Selected.Num() != 1 || !ExactPlace) return false;
		if (!CheckSeesSelected()) return Fail(TEXT("A part that was jumped to can't be seen"));
		return Next();
	case StillThere:
		if (CheckTime < 1.5f) return false;
		// Only a flying player stays up there.
		if (!GetOwner()->GetActorLocation().Equals(CheckStood, 5)) return Fail(TEXT("The player didn't stay where a part was brought into view"));
		UE_LOG(LogDesignerToolsCheck, Display, TEXT("Jumped to %s, with %d parts hidden that were in front"), KindList.IsEmpty() ? TEXT("a part") : *KindList[0].Name, AsideIds.Num());
		if (OutlineEdges.IsEmpty()) return Fail(TEXT("The part that was jumped to has no outline"));
		Picture(TEXT("15-jumped-to"));
		return Next();
	case SaveHidden:
		// Parts that are hidden for now still belong in the file.
		CheckSaved.Empty();
		Key(EKeys::LeftControl, IE_Pressed);
		Tap(Shortcuts::Save);
		return Next();
	case CompareSaved:
		if (CheckSaved.IsEmpty()) return false;
		Key(EKeys::LeftControl, IE_Released);
		if (!DesignToolsCheckHelp::IsSavedWhole(CheckSaved)) return Fail(FString::Printf(TEXT("The file saved with %d parts hidden isn't like the original"), AsideIds.Num()));
		UE_LOG(LogDesignerToolsCheck, Display, TEXT("The file saved with %d parts hidden is like the original"), AsideIds.Num());
		return Go(NextTool);
	case WalkBack:
		if (bCursorShown) return false;
		CheckPose.Reset();
		Tap(EKeys::Home);
		return Next();
	case SeeAgain:
		if (!CheckSeesSelected()) return false;
		return Next();
	case Clear:
		if (bCursorShown) return false;
		// Clears the selection.
		Tap(EKeys::RightMouseButton);
		return Next();
	case Close:
		if (!Selected.IsEmpty()) return false;
		Tap(EKeys::RightMouseButton);
		return Next();
	case Closed:
		CheckPose.Reset();
		return !bSelecting;
	default:
		// The host gives up after a while.
		return false;
	}
}
