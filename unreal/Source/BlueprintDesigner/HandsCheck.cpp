#include "BuildHands.h"

#include "BuildGunView.h"
#include "Components/StaticMeshComponent.h"
#include "DesignTools.h"
#include "DesignerPawn.h"
#include "Engine/Engine.h"
#include "GameFramework/PlayerController.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "MovingDoors.h"
#include "PartView.h"
#include "PlayerMovement.h"
#include "ProceduralMeshComponent.h"

DEFINE_LOG_CATEGORY_STATIC(LogDesignerHands, Log, All);

namespace
{
const TCHAR* Modes[] = {TEXT("Look"), TEXT("Menu"), TEXT("Build"), TEXT("Dismantle"), TEXT("Customize")};
const TCHAR* Holograms[] = {TEXT("valid"), TEXT("warning"), TEXT("blocked")};

bool IsSameFile(const FString& One, const FString& Other)
{
	TArray<uint8> A, B;
	return FFileHelper::LoadFileToArray(A, *One) && FFileHelper::LoadFileToArray(B, *Other) && A == B;
}
}

/**
 * The steps for building in the scripts of unreal/checks, besides those in ScreensCheck.cpp:
 *   stand x y z          flies there, eyes at that height
 *   aim x y z            looks at a point
 *   scroll n             turns the wheel, up for more than 0
 *   take class-path      puts a part in hand
 *   is text              the text is in what the log then shows: the mode, what is in hand, the hologram and why
 *   ghost x y z yaw      where the first hologram is, within 1 cm and 1 degree
 *   ground n z n z ...   exactly these feet of the only hologram, by number, have the ground at another height, to 1 cm
 *   moves n cm           the player's own speed over the ground is n cm/s, give or take cm. rises is the same upward
 *   lands x y z          where the jump pad in hand throws the player, within 50 cm
 *   opened name n        the nearest door whose id has the name is n percent open, to 1
 *   cabin z              the floor of the nearest elevator's cabin is z cm above its lowest stop, within 1 cm
 *   boxes n red          how many clearance boxes there are, and how many of them are red
 *   hold name            takes the blueprint that save made in hand
 *   carried x y z        one of the holograms of what is carried is there, to 1 cm
 *   collect              Unreal cleans up what nothing holds on to
 *   holds yes, or no     a dismantle click is being held and will take something away
 *   gun move             the move that the build gun is in: away, equip, idle, run, sprint, build or dismantle. Without the exported gun this passes
 *   tool text            the text is in the title or the hint of the tools for whole designs
 *   save name, same name saves, and compares with the sample
 */
bool UBuildHands::Check(const FString& Verb, const FString& Rest, const FString& Folder, FString& Why)
{
	APlayerController* Player = Pawn().GetController<APlayerController>();
	TArray<FString> Words;
	Rest.ParseIntoArrayWS(Words);
	const auto Number = [&Words](int32 I) { return Words.IsValidIndex(I) ? FCString::Atod(*Words[I]) : 0; };
	Why = FString::Printf(TEXT("mode %s, %s, %d holograms, at %s, %s, build mode %s, %d marked, only \"%s\", %s"), Modes[int32(State.Mode)], *State.InHand.Id, State.Holograms, *State.Place,
		Holograms[int32(State.Hologram)], State.BuildModes.IsValidIndex(State.BuildMode) ? *State.BuildModes[State.BuildMode] : TEXT("none"), State.Marked.Num(), *State.OnlyType,
		State.bLocked ? TEXT("locked") : State.bStarted ? TEXT("started") : TEXT("loose"));
	Why += TEXT(" | ") + FString::Join(State.Issues, TEXT(" ")) + TEXT(" | ") + State.Hint + TEXT(" | pointed at ") + (Pointed ? Pointed->ToCompactString() : TEXT("nothing")) + TEXT(" ") + Aimed;

	if (Verb == TEXT("stand"))
	{
		Pawn().GetCharacterMovement()->SetMovementMode(MOVE_Flying);
		Pawn().GetCharacterMovement()->Velocity = FVector::ZeroVector;
		FVector Eye;
		FRotator View;
		Player->GetPlayerViewPoint(Eye, View);
		return Pawn().SetActorLocation(FVector(Number(0), Number(1), Number(2)) - (Eye - Pawn().GetActorLocation()), false);
	}
	if (Verb == TEXT("aim"))
	{
		FVector Eye;
		FRotator View;
		Player->GetPlayerViewPoint(Eye, View);
		Player->SetControlRotation((FVector(Number(0), Number(1), Number(2)) - Eye).Rotation());
		return true;
	}
	if (Verb == TEXT("scroll"))
	{
		Player->InputKey(FInputKeyEventArgs::CreateSimulated(EKeys::MouseWheelAxis, IE_Pressed, Number(0)));
		return true;
	}
	if (Verb == TEXT("take")) return TakePart(Rest), true;
	if (Verb == TEXT("is"))
	{
		if (!Why.Contains(Rest)) return false;
		UE_LOG(LogDesignerHands, Display, TEXT("%s"), *Why);
		return true;
	}
	Why += FString::Printf(TEXT(" | %d boxes, %d red"), State.Boxes, State.RedBoxes);
	if (Verb == TEXT("boxes")) return State.Boxes == Number(0) && State.RedBoxes == Number(1);
	if (Verb == TEXT("moves") || Verb == TEXT("rises"))
	{
		const FVector Speed = Pawn().GetVelocity();
		Why = TEXT("the player moves at ") + Speed.ToCompactString() + TEXT(", from ") + Pawn().GetActorLocation().ToCompactString();
		if (FMath::Abs((Verb == TEXT("moves") ? Speed.Size2D() : Speed.Z) - Number(0)) > Number(1)) return false;
		UE_LOG(LogDesignerHands, Display, TEXT("%s"), *Why);
		return true;
	}
	if (Verb == TEXT("lands"))
	{
		const TOptional<FVector> At = Pawn().GetParts().GetLanding();
		Why = TEXT("it lands at ") + (At ? At->ToCompactString() : TEXT("no place"));
		return At && FVector::Dist(*At, FVector(Number(0), Number(1), Number(2))) <= 50;
	}
	if (Verb == TEXT("opened"))
	{
		// The one nearest to the player.
		double Nearest = TNumericLimits<double>::Max();
		TOptional<float> Found;
		for (const auto& [Id, Part] : Pawn().GetParts().All())
			if (const TOptional<float> Open = Words.IsEmpty() || !Id.Contains(Words[0]) ? TOptional<float>() : Pawn().GetParts().GetDoors().OpenOf(Id))
				if (const double Away = FVector::Dist(Part.Shape->GetComponentLocation(), Pawn().GetActorLocation()); Away < Nearest) Nearest = Away, Found = Open;
		if (Found) Why = FString::Printf(TEXT("it is %.0f percent open"), *Found * 100);
		return Found && FMath::Abs(*Found * 100 - Number(1)) <= 1;
	}
	if (Verb == TEXT("cabin"))
	{
		double Nearest = TNumericLimits<double>::Max();
		TOptional<double> Found;
		for (const auto& [Id, Part] : Pawn().GetParts().All())
			if (const TOptional<double> Height = Pawn().GetParts().GetDoors().HeightOf(Id))
				if (const double Away = FVector::Dist(Part.Shape->GetComponentLocation(), Pawn().GetActorLocation()); Away < Nearest) Nearest = Away, Found = Height;
		if (Found) Why = FString::Printf(TEXT("it is at %.0f"), *Found);
		return Found && FMath::Abs(*Found - Number(0)) <= 1;
	}
	if (Verb == TEXT("ghost"))
	{
		TArray<FString> At;
		State.Place.ParseIntoArrayWS(At);
		if (At.Num() != 4) return false;
		for (int32 I = 0; I < Words.Num(); ++I)
		{
			const double Away = FCString::Atod(*At[I]) - Number(I);
			if (FMath::Abs(I == 3 ? FRotator::NormalizeAxis(Away) : Away) > 1) return false;
		}
		return true;
	}
	if (Verb == TEXT("ground"))
	{
		if (State.Holograms != 1) return false;
		const TArray<TSharedPtr<FJsonValue>> All = Pawn().PartsOnScreen().GhostFeet();
		TMap<int32, double> Found;
		Why = TEXT("it is");
		for (const TSharedPtr<FJsonValue>& Foot : All.IsEmpty() ? TArray<TSharedPtr<FJsonValue>>() : All[0]->AsObject()->GetArrayField(TEXT("feet")))
		{
			Found.Add(Foot->AsArray()[0]->AsNumber(), Foot->AsArray()[1]->AsNumber());
			Why += FString::Printf(TEXT(" %.0f %.2f"), Foot->AsArray()[0]->AsNumber(), Foot->AsArray()[1]->AsNumber());
		}
		if (Found.Num() * 2 != Words.Num()) return false;
		for (int32 I = 0; I < Words.Num(); I += 2)
			if (const double* Z = Found.Find(Number(I)); !Z || FMath::Abs(*Z - Number(I + 1)) > 1) return false;
		return true;
	}
	if (Verb == TEXT("hold")) return Pawn().GetTools().HoldBlueprint(Folder / Rest + TEXT(".sbp")), true;
	if (Verb == TEXT("carried"))
	{
		const FVector At(Number(0), Number(1), Number(2));
		Why = TEXT("they are at");
		for (const FShownPart& Part : Pawn().PartsOnScreen().Holograms())
		{
			if (Part.Pieces.IsEmpty()) continue;
			const FVector Place = (Part.Places[0].Inverse() * Part.Pieces[0]->GetComponentTransform()).GetLocation();
			if (Place.Equals(At, 1)) return true;
			Why += TEXT(" ") + Place.ToCompactString();
		}
		return false;
	}
	if (Verb == TEXT("holds"))
	{
		Why = FString::Printf(TEXT("the hold is at %.2f"), State.HoldProgress);
		return (State.HoldProgress > 0) == (Rest == TEXT("yes"));
	}
	if (Verb == TEXT("gun"))
	{
		const FString Doing = Pawn().GetGun().Doing();
		Why = TEXT("the gun is in ") + Doing;
		if (Doing != Rest && Doing != TEXT("none")) return false;
		UE_LOG(LogDesignerHands, Display, TEXT("%s"), *Why);
		return true;
	}
	if (Verb == TEXT("tool"))
	{
		Why = Pawn().GetTools().Title() + TEXT(" | ") + Pawn().GetTools().Hint();
		return Why.Contains(Rest);
	}
	if (Verb == TEXT("save")) return Pawn().Save(Folder / Rest + TEXT(".sbp"), true), true;
	if (Verb == TEXT("same"))
	{
		FString Sample;
		if (!FParse::Value(FCommandLine::Get(), TEXT("Blueprint="), Sample)) return false;
		return IsSameFile(Folder / Rest + TEXT(".sbp"), Sample) && IsSameFile(Folder / Rest + TEXT(".sbpcfg"), FPaths::ChangeExtension(Sample, TEXT("sbpcfg")));
	}
	// What nothing holds on to is gone after this, as it is once a minute anyway.
	if (Verb == TEXT("collect")) return GEngine->ForceGarbageCollection(true), true;
	Why = TEXT("there is no such step");
	return false;
}
