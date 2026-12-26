#include "TubeRide.h"

#include "Algo/BinarySearch.h"
#include "BuildSounds.h"
#include "Components/StaticMeshComponent.h"
#include "DesignerPawn.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "PartView.h"

// The numbers are the game's own, from its player and Build_PipeHyperStart, in cm and seconds. How it puts them together
// isn't in its data, so that is a guess, except where satisfactory.wiki.gg/wiki/Hypertube says it.

namespace
{
/** The ball in front of an entrance that takes the player in, and where a tube joins it, facing ahead. */
const FVector Mouth(-310, 0, 106.8), Joint(-191, 0, 100);
constexpr double MouthSize = 163.96;
/** An entrance makes the player this much faster (mInitialMinSpeedFactor). The wiki measured the same for each in a row of them. */
constexpr double EntranceBoost = 1.2;
/** mMinPipeSpeed and mPipeConstantAcceleration. The first one times the boost is the 54 km/h that the wiki measured. */
constexpr double LeastSpeed = 1250, Push = 160;
/** On the level, the player gets this fast without doing anything, and stays as fast as they are above it (50 km/h, from the wiki). */
constexpr double CruiseSpeed = 1389;
constexpr double Gravity = 1500;
/** mPipeCurveDamping: how much a bend takes away. That it goes by how far the tube turns within a sixtieth of a second is a guess. */
constexpr double BendLoss = 1.8, BendTime = 1. / 60;
constexpr double EjectOffset = 100, Immunity = 0.5;
/** How far ahead E chooses the way (about 130 m, from the wiki). */
constexpr double SeesAhead = 13000;
/** How fast the player is drawn to the middle of the tube, a guess. */
constexpr float DrawnIn = 8;
}

FVector UTubeRide::FWay::PlaceAt(double Distance) const
{
	const int32 Next = FMath::Clamp(Algo::LowerBound(Along, Distance), 1, Along.Num() - 1);
	return FMath::Lerp(Points[Next - 1], Points[Next], FMath::GetRangePct(Along[Next - 1], Along[Next], FMath::Clamp(Distance, 0.0, Length())));
}

FVector UTubeRide::FWay::HeadingAt(double Distance) const
{
	// Over a stretch, so that it doesn't jump at each point.
	constexpr double Reach = 25;
	return (PlaceAt(FMath::Min(Distance + Reach, Length())) - PlaceAt(FMath::Max(Distance - Reach, 0.0))).GetSafeNormal();
}

UTubeRide::UTubeRide()
{
	PrimaryComponentTick.bCanEverTick = true;
	PrimaryComponentTick.TickGroup = TG_PrePhysics;
}

void UTubeRide::BeginPlay()
{
	Super::BeginPlay();
	Pawn = CastChecked<ADesignerPawn>(GetOwner());
	Pawn->GetCharacterMovement()->AddTickPrerequisiteComponent(this);
	Pawn->OnReply.AddUObject(this, &UTubeRide::Hear);
}

void UTubeRide::Add(const FJsonObject& Part, const FTransform& Place)
{
	bKnown = false;
	if (Part.GetStringField(TEXT("type")).EndsWith(TEXT("Build_PipeHyperStart_C"))) Entrances.Add(Part.GetStringField(TEXT("id")), Place);
}

void UTubeRide::Play(const TCHAR* Event) const
{
	if (UBuildSounds* Sounds = GetWorld()->GetSubsystem<UBuildSounds>()) Sounds->Play(Event);
}

void UTubeRide::TickComponent(float Seconds, ELevelTick Type, FActorComponentTickFunction* Function)
{
	Super::TickComponent(Seconds, Type, Function);
	const UCharacterMovementComponent& Movement = *Pawn->GetCharacterMovement();
	// Whoever flies or is put somewhere else has left. The game may not let one fly out of a tube.
	if (bRides && Movement.MovementMode != MOVE_None) Stop();
	if (bRides) Ride(Seconds);
	else LookForEntrance(Movement);
}

void UTubeRide::LookForEntrance(const UCharacterMovementComponent& Movement)
{
	// That it leaves alone who flies is a guess. It would be in the way of building.
	if (!Movement.IsMovingOnGround() && !Movement.IsFalling()) return Inside.Reset();
	float Radius, Half;
	Pawn->GetSimpleCollisionCylinder(Radius, Half);
	const FVector Middle = Pawn->GetActorLocation(), Up(0, 0, Half - Radius);
	for (const auto& [Id, Place] : Entrances)
	{
		if (FMath::PointDistToSegment(Place.TransformPosition(Mouth), Middle - Up, Middle + Up) > MouthSize + Radius)
		{
			Inside.Remove(Id);
			continue;
		}
		bool bWasInside;
		Inside.Add(Id, &bWasInside);
		if (bWasInside || (Id == Left && GetWorld()->GetTimeSeconds() - LeftAt < Immunity)) continue;
		if (bKnown) return Enter(Id);
		if (Asked.IsEmpty()) Pawn->Ask(TEXT("ride"));
		Asked = Id;
	}
}

void UTubeRide::Hear(const FJsonObject& Reply)
{
	if (FString To; Reply.TryGetStringField(TEXT("to"), To) && To == TEXT("ride")) Asked.Empty();
	if (Reply.GetStringField(TEXT("is")) != TEXT("ride")) return;
	const auto ToEnd = [](const TArray<TSharedPtr<FJsonValue>>& End) { return FEnd(End[0]->AsNumber(), End[1]->AsNumber()); };
	const TArray<TSharedPtr<FJsonValue>>& Found = Reply.GetArrayField(TEXT("ways"));
	// shortcut: the choices belong to the numbers of the ways, so they can end up at another junction when tubes are changed for just as many others. Remember them by place if anybody notices.
	if (Found.Num() != Ways.Num()) Chosen.Reset();
	Ways.Reset();
	for (const TSharedPtr<FJsonValue>& Value : Found)
	{
		FWay& Added = Ways.AddDefaulted_GetRef();
		const TArray<TSharedPtr<FJsonValue>>& Numbers = Value->AsObject()->GetArrayField(TEXT("points"));
		for (int32 I = 0; I + 2 < Numbers.Num(); I += 3)
		{
			const FVector Point(Numbers[I]->AsNumber(), Numbers[I + 1]->AsNumber(), Numbers[I + 2]->AsNumber());
			Added.Along.Add(Added.Points.IsEmpty() ? 0 : Added.Along.Last() + FVector::Dist(Added.Points.Last(), Point));
			Added.Points.Add(Point);
		}
		for (int32 End = 0; End < 2; ++End)
			for (const TSharedPtr<FJsonValue>& Next : Value->AsObject()->GetArrayField(TEXT("on"))[End]->AsArray()) Added.On[End].Add(ToEnd(Next->AsArray()));
	}
	Starts.Reset();
	for (const auto& [Id, Start] : Reply.GetObjectField(TEXT("entrances"))->Values) Starts.Add(FString(Id), ToEnd(Start->AsArray()));
	bKnown = true;
	const FString Id = Asked;
	Asked.Empty();
	Enter(Id);
}

void UTubeRide::Enter(const FString& Id)
{
	const FEnd* Start = Starts.Find(Id);
	UCharacterMovementComponent& Movement = *Pawn->GetCharacterMovement();
	if (!Start || (!Movement.IsMovingOnGround() && !Movement.IsFalling())) return;
	Way = Start->Key;
	const int32 End = Start->Value;
	const FVector In = -OutOf(FEnd(Way, End)).GetUnitAxis(EAxis::X);
	const double Entry = FMath::Max(LeastSpeed, Movement.Velocity | In) * EntranceBoost;
	At = End ? Ways[Way].Length() : 0;
	Speed = End ? -Entry : Entry;
	Least = LeastSpeed;
	Heading = In;
	Aside = Pawn->GetPawnViewLocation() - Ways[Way].PlaceAt(At);
	Inside.Reset();
	bRides = true;
	Movement.DisableMovement();
	Play(TEXT("Play_EnterTube"));
	Play(TEXT("Play_AmbienceTube_Client"));
}

FTransform UTubeRide::OutOf(const FEnd& End) const
{
	const FWay& Its = Ways[End.Key];
	const double Place = End.Value ? Its.Length() : 0;
	return FTransform((Its.HeadingAt(Place) * (End.Value ? 1 : -1)).ToOrientationQuat(), Its.PlaceAt(Place));
}

const UTubeRide::FEnd* UTubeRide::OnFrom(const FEnd& End) const
{
	const TArray<FEnd>& Next = Ways[End.Key].On[End.Value];
	return Next.IsEmpty() ? nullptr : &Next[Chosen.FindRef(End) % Next.Num()];
}

void UTubeRide::Ride(double Seconds)
{
	const FRotator View = Pawn->GetControlRotation();
	// The movement took this from the keys or the stick in the last frame.
	const double Pressed = Pawn->GetLastMovementInputVector() | FRotator(0, View.Yaw, 0).Vector();
	const double Sign = Speed < 0 ? -1 : 1;
	// Along the way of travel. Ahead is where the player looks, so after turning round, back speeds them up.
	const double Wish = Pressed * (View.Vector() | Heading);
	double Fast = FMath::Abs(Speed);

	if (Wish < -0.1) Fast += Wish * Push * Seconds;
	else if (Fast < CruiseSpeed) Fast = FMath::Min(CruiseSpeed, Fast + Push * (1 + Wish) * Seconds);
	const FWay& Here = Ways[Way];
	const double Turn = 1 - (Heading | Here.HeadingAt(At + Speed * BendTime) * Sign), Kept = FMath::Max(0.0, 1 - BendLoss * Turn * Seconds / BendTime);
	Fast *= Kept;
	// What the keys and bends take away comes back slowly. A slope takes nothing below that, unless the player lets it.
	Least = Wish < -0.1 ? FMath::Clamp(Fast, 0.0, Least) : FMath::Min(LeastSpeed, Least * Kept + Push * Seconds);
	const double Sloped = Fast - Heading.Z * Gravity * Seconds;
	Fast = Wish < -0.1 ? Sloped : FMath::Max(Sloped, FMath::Min(Fast, Least));
	// Below 0 the player goes back.
	Speed = Fast * Sign;
	At += Speed * Seconds;

	while (At < 0 || At > Ways[Way].Length())
	{
		const FEnd From(Way, At < 0 ? 0 : 1);
		const double Over = At < 0 ? -At : At - Ways[Way].Length();
		const FEnd* Next = OnFrom(From);
		if (!Next) return Leave();
		const FEnd To = *Next;
		if (Ways[Way].On[From.Value].Num() > 1) Play(TEXT("Sfx_HyperTube_Junction_Whoosh"));
		// Who comes back through a branch takes its usual way the next time (from the wiki).
		else for (const FEnd& Back : Ways[To.Key].On[1 - To.Value]) Chosen.Remove(Back);
		Way = To.Key;
		At = To.Value ? Ways[Way].Length() - Over : Over;
		Speed = FMath::Abs(Speed) * (To.Value ? -1 : 1);
	}

	const FVector Now = Ways[Way].HeadingAt(At) * (Speed < 0 ? -1 : 1);
	// The view turns with the tube, and not when the player turns round in it. How the game does this is a guess.
	if ((Now | Heading) > 0)
	{
		const FRotator Old = Heading.Rotation(), New = Now.Rotation();
		FRotator Turned = View;
		// Straight up and down, there is no telling where ahead is.
		if (Heading.Size2D() > 0.1 && Now.Size2D() > 0.1) Turned.Yaw += FRotator::NormalizeAxis(New.Yaw - Old.Yaw);
		Turned.Pitch = FMath::Clamp(FRotator::NormalizeAxis(View.Pitch) + FRotator::NormalizeAxis(New.Pitch - Old.Pitch) * (View.Vector() | Heading), -89.0, 89.0);
		Pawn->GetController()->SetControlRotation(Turned);
	}
	Heading = Now;
	Aside = FMath::VInterpTo(Aside, FVector::ZeroVector, Seconds, DrawnIn);
	Pawn->SetActorLocation(Ways[Way].PlaceAt(At) + Aside - FVector(0, 0, Pawn->BaseEyeHeight));
	Pawn->GetCharacterMovement()->Velocity = Heading * FMath::Abs(Speed);
	LookAhead();
}

void UTubeRide::LookAhead()
{
	Ahead.Reset();
	FEnd End(Way, Speed < 0 ? 0 : 1);
	double Far = Speed < 0 ? At : Ways[Way].Length() - At;
	// Tubes can go round in a circle.
	for (int32 I = 0; I <= Ways.Num() && Far < SeesAhead; ++I)
	{
		const FEnd* Next = OnFrom(End);
		if (!Next) break;
		if (Ways[End.Key].On[End.Value].Num() > 1)
		{
			Ahead = End;
			End = FEnd(Next->Key, 1 - Next->Value);
			break;
		}
		End = FEnd(Next->Key, 1 - Next->Value);
		Far += Ways[End.Key].Length();
	}
	if (!Pointer && Ahead && Arrow)
	{
		Pointer = NewObject<UStaticMeshComponent>(GetOwner());
		Pointer->SetStaticMesh(Arrow);
		for (int32 Slot = 0; Slot < Pointer->GetNumMaterials(); ++Slot) Pointer->SetMaterial(Slot, MakeTint(FLinearColor(1, 0.35f, 0.05f), 0.6f, this));
		Pointer->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Pointer->SetCastShadow(false);
		Pointer->RegisterComponent();
	}
	if (!Pointer) return;
	Pointer->SetVisibility(Ahead.IsSet());
	if (Ahead) Pointer->SetWorldTransform(OutOf(End));
}

void UTubeRide::Switch()
{
	if (!Ahead) return;
	int32& Which = Chosen.FindOrAdd(*Ahead);
	Which = (Which + 1) % Ways[Ahead->Key].On[Ahead->Value].Num();
	Play(TEXT("Sfx_HyperTube_Junction_Select"));
}

void UTubeRide::Leave()
{
	const FTransform Out = OutOf(FEnd(Way, At < 0 ? 0 : 1));
	const FVector To = Out.GetUnitAxis(EAxis::X);
	Left.Empty();
	for (const auto& [Id, Place] : Entrances)
		if (FVector::Dist(Place.TransformPosition(Joint), Out.GetLocation()) < 30) Left = Id;
	LeftAt = GetWorld()->GetTimeSeconds();
	const double Fast = FMath::Abs(Speed);
	Stop();
	Pawn->SetActorLocation(Out.GetLocation() + To * EjectOffset);
	UCharacterMovementComponent& Movement = *Pawn->GetCharacterMovement();
	Movement.SetMovementMode(MOVE_Falling);
	Movement.Velocity = To * Fast;
	Play(TEXT("Play_ExitTube"));
	// The next entrance of a cannon is right there, and in a moment the player would be past it.
	LookForEntrance(Movement);
}

void UTubeRide::Stop()
{
	bRides = false;
	Ahead.Reset();
	if (Pointer) Pointer->SetVisibility(false);
	Play(TEXT("Stop_AllSoundsInsideTube"));
}
