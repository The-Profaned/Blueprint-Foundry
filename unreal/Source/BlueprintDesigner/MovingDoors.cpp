#include "MovingDoors.h"

#include "Algo/AnyOf.h"
#include "BuildSounds.h"
#include "BuildHands.h"
#include "DesignerPawn.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "PartInstances.h"
#include "PartSolids.h"
#include "SignPictures.h"

namespace
{
/** mSpeed of Build_Elevator, in cm/s, and the times in the headers of FGBuildableElevator, in seconds. That the cabin moves evenly is a guess: nothing in the files names a curve. */
constexpr double CabinSpeed = 800;
constexpr float OpensFor = 1, WaitsFor = 3, PauseToLeave = 0.5, PauseToOpen = 0.5;
/** mButtonRadius of BP_ElevatorCabin. The button of a stop is the same mesh, 1.2 times as large. */
constexpr double ButtonRadius = 7;
const FVector CallButton(397.1154, -184.68242, 162.62872);
/** The colors of FGElevatorTypes.h. */
const FLinearColor Idle(0.2f, 0.2f, 0.2f), Goal(0, 1, 0.5f), Queued(0.8f, 0.8f, 0.8f), Here(0.5f, 1, 0.1f);
/** Half the box in which the game's cabin carries whoever is in it. It stands on the cabin's floor. */
const FVector Inside(400, 400, 200);
}

struct UMovingDoors::FKind
{
	/** The middle and half the size of the box in which the player opens it: from the game's Deco_Door parts for walls, and the box around the door of the floor stop. 32 cm by their scale. */
	FVector Middle, Reach;
	/** How much of the way it goes in a second. mMovementRate of the game's walls, in hundredths. That it isn't cm per second fits how long the doors' sounds are. For a floor stop, mDurationToOpenDoors and mDurationToCloseDoors. */
	float Rate;
	/** EasingFunction of the game's walls, and the timeline of the floor stop. */
	enum { Even, ExpoInOut, Smooth } Ease;
	/** mDurationToWaitAtStop. */
	float Waits = 0;
	/** How far each half goes to its side, in cm. Measured in a picture of the game. Zero for doors that their material moves. */
	float Slides = 0;
	/** The events that sound when it starts to open and to close. That those with Start in their name sound together with the other is a guess. */
	TArray<const TCHAR*, TInlineAllocator<2>> Opens, Closes;
};

UMovingDoors::UMovingDoors()
{
	PrimaryComponentTick.bCanEverTick = true;
	// With the player's movement, which waits for it.
	PrimaryComponentTick.TickGroup = TG_PrePhysics;
}

void UMovingDoors::BeginPlay()
{
	Super::BeginPlay();
	// The player is carried in the same picture in which the cabin moves, or it would seem to shake.
	if (const ACharacter* Player = Cast<ACharacter>(GetOwner())) Player->GetCharacterMovement()->AddTickPrerequisiteComponent(this);
}

const UMovingDoors::FKind* UMovingDoors::KindOf(const FString& Type)
{
	static const FKind Center{{0, 0, 150}, {502, 234, 136}, 2, FKind::ExpoInOut, 0, 0, {TEXT("Play_B_Doors_Opening")}, {TEXT("Play_B_Doors_Closing")}},
		Side{{0, -195, 150}, Center.Reach, 2, FKind::ExpoInOut, 0, 0, Center.Opens, Center.Closes},
		Gate{{0, -200, 200}, {791, 672, 192}, 1.25, FKind::Even, 0, 0, {TEXT("Play_B_Doors_Big_Opening_Start"), TEXT("Play_B_Doors_Big_Opening")}, {TEXT("Play_B_Doors_Big_Closing_Start"), TEXT("Play_B_Doors_Big_Closing")}},
		Garage{Gate.Middle, Gate.Reach, 1.25, FKind::Even, 0, 0, {TEXT("Play_B_Doors_Big_Opening_Start"), TEXT("Play_B_Doors_GarageDoor_Opening")}, {TEXT("Play_B_Doors_Big_Closing_Start"), TEXT("Play_B_Doors_GarageDoor_Closing")}},
		Stop{{393, 5, 146}, {174, 131, 148}, 1, FKind::Smooth, 3, 100, {TEXT("Sfx_PElevator_DoorOpen")}, {TEXT("Sfx_PElevator_DoorClose")}};
	if (Type.Contains(TEXT("Build_ElevatorFloorStop"))) return &Stop;
	if (Type.Contains(TEXT("Build_BigGarageDoor_"))) return &Garage;
	if (Type.Contains(TEXT("Build_Gate_Automated_"))) return &Gate;
	if (Type.Contains(TEXT("_SDoor_8x4")) || Type.Contains(TEXT("Build_Wall_Door_8x4_03"))) return &Side;
	return Type.Contains(TEXT("_CDoor_8x4")) || Type.Contains(TEXT("Build_Wall_Door_8x4_01")) ? &Center : nullptr;
}

float UMovingDoors::Shown(const FDoor& Door)
{
	if (Door.Kind->Ease == FKind::Smooth) return FMath::SmoothStep(0.f, 1.f, Door.Moved);
	return Door.Kind->Ease == FKind::ExpoInOut ? FMath::InterpExpoInOut(0.f, 1.f, Door.Moved) : Door.Moved;
}

void UMovingDoors::Show(const FString& Id, const FDoor& Door)
{
	if (Door.Kind->Slides == 0) return Drawn->SetState(Id, Shown(Door) * 100);
	for (int32 I = 0; I < Door.Halves.Num(); ++I)
	{
		// The left half comes first, and is on the side of Y.
		const FVector Way(0, (I == 0 ? 1 : -1) * Shown(Door) * Door.Kind->Slides, 0);
		Drawn->Move(Id, Door.Halves[I].Key, Door.Halves[I].Value * FTransform(Way));
		if (Door.Solid.IsValid() && Door.Solid->Moving.IsValidIndex(I)) Door.Solid->Moving[I]->SetWorldTransform(FTransform(Way) * Door.At);
	}
}

void UMovingDoors::Add(const FJsonObject& Part, const FTransform& At, UPartInstances& Instances, USolidPart* Solid)
{
	const FString Type = Part.GetStringField(TEXT("type")), Id = Part.GetStringField(TEXT("id"));
	const UPartInstances::FPart* Look = Instances.Find(Id);
	if (!Look) return;
	Drawn = &Instances;
	const TArray<TSharedPtr<FJsonValue>> *Pieces, *State;
	if (Type.EndsWith(TEXT(".Build_Elevator_C")) && Part.TryGetArrayField(TEXT("pieces"), Pieces))
		for (const TSharedPtr<FJsonValue>& Piece : *Pieces)
			if (UPartSolids::IsCabin(*Piece->AsObject())) AddCabin(Id, *Piece->AsObject(), Part, At, Solid);
	const FKind* Kind = KindOf(Type);
	if (!Kind) return;
	const bool bNew = !Doors.Contains(Id);
	FDoor& Door = Doors.FindOrAdd(Id);
	Door.Kind = Kind;
	Door.At = At;
	Door.Solid = Solid;
	Door.Halves.Reset();
	for (int32 I = 0; I < Look->Draws.Num(); ++I)
		if (UPartSolids::IsHalf(Look->Draws[I].Mesh->GetName())) Door.Halves.Emplace(I, Look->Draws[I].At);
	Door.Stays.Reset();
	if (Part.TryGetArrayField(TEXT("state"), State) && !State->IsEmpty()) Door.Stays = (*State)[0]->AsNumber() / 100;
	if (bNew) Door.Moved = Door.Goal = Door.Stays.Get(0);
	Show(Id, Door);
	// It was drawn closed just now, so the next tick shows it once more where it stands.
	Door.bMoves = true;
}

void UMovingDoors::AddCabin(const FString& Id, const FJsonObject& Piece, const FJsonObject& Part, const FTransform& At, USolidPart* Solid)
{
	const TArray<TSharedPtr<FJsonValue>>*Place, *Buttons = nullptr;
	if (!Piece.TryGetArrayField(TEXT("at"), Place)) return;
	const double Saved = (*Place)[2]->AsNumber();
	const FTransform Down(FVector(0, 0, -Saved));
	const bool bNew = !Cabins.Contains(Id);
	FCabin& Cabin = Cabins.FindOrAdd(Id);
	Cabin.At = At;
	Cabin.Saved = Saved;
	Cabin.Solid = Solid;
	Cabin.Draws.Reset();
	TArray<int32> Faces;
	const TArray<FPartDraw>& Draws = Drawn->Find(Id)->Draws;
	for (int32 I = 0; I < Draws.Num(); ++I)
	{
		const FString Mesh = Draws[I].Mesh->GetName();
		const bool bButton = Mesh.Contains(TEXT("SM_ElevatorButton_"));
		if (bButton) Faces.Add(I);
		if (bButton || Mesh.Contains(TEXT("SM_ElevatorCabin_")) || Mesh.Contains(TEXT("SM_ElevatorConsole_"))) Cabin.Draws.Emplace(I, Draws[I].At * Down);
	}
	Cabin.Floors.Reset();
	Part.TryGetArrayField(TEXT("buttons"), Buttons);
	for (int32 I = 0; Buttons && I < Buttons->Num(); ++I)
	{
		const TSharedPtr<FJsonObject> Look = (*Buttons)[I]->AsObject();
		FFloor Floor;
		// Without its stop, a button does nothing.
		if (!Look->TryGetStringField(TEXT("stop"), Floor.Stop)) continue;
		Floor.Name = Look->GetStringField(TEXT("name"));
		Floor.Height = Look->GetNumberField(TEXT("height"));
		const TArray<TSharedPtr<FJsonValue>>& Where = Look->GetArrayField(TEXT("at"));
		Floor.Button = FVector(Where[0]->AsNumber(), Where[1]->AsNumber(), Where[2]->AsNumber() - Saved);
		Floor.Draw = Faces.IsValidIndex(I) ? Faces[I] : INDEX_NONE;
		Floor.Look = Look;
		const TArray<TSharedPtr<FJsonValue>>& Light = Look->GetArrayField(TEXT("light"));
		Floor.Light = FLinearColor(Light[0]->AsNumber(), Light[1]->AsNumber(), Light[2]->AsNumber());
		Cabin.Floors.Add(Floor);
	}
	Cabin.Asked.RemoveAll([&Cabin](const FString& Stop) { return !Cabin.FloorOf(Stop); });
	// Its stop can be gone or somewhere else after a change. Then the cabin is where the file has it, as for a new one.
	const FFloor* Last = Cabin.FloorOf(Cabin.Stop);
	const bool bRides = Cabin.Ride == ERide::Moving && !Cabin.Asked.IsEmpty();
	if (bNew || (!bRides && !(Last && FMath::IsNearlyEqual(Last->Height, Cabin.Height, 1.0))))
	{
		Cabin.Height = Saved;
		Cabin.Asked.Reset();
		Cabin.Ride = ERide::Idle;
		Cabin.Way = 0;
		const FFloor* There = Cabin.Floors.FindByPredicate([Saved](const FFloor& Each) { return FMath::IsNearlyEqual(Each.Height, Saved, 1.0); });
		Cabin.Stop = There ? There->Stop : FString();
	}
	Show(Id, Cabin);
	Cabin.bMoves = true;
}

const UMovingDoors::FFloor* UMovingDoors::FCabin::Next()
{
	if (Asked.IsEmpty()) return nullptr;
	if (Way == 0) Way = FloorOf(Asked[0])->Height < Height ? -1 : 1;
	for (int32 Turn = 0; Turn < 2; ++Turn, Way = -Way)
	{
		const FFloor* Nearest = nullptr;
		for (const FString& Id : Asked)
		{
			const FFloor* Floor = FloorOf(Id);
			const double Ahead = (Floor->Height - Height) * Way;
			if (Ahead >= 0 && (!Nearest || Ahead < (Nearest->Height - Height) * Way)) Nearest = Floor;
		}
		if (Nearest) return Nearest;
	}
	return nullptr;
}

const UMovingDoors::FCabin* UMovingDoors::CabinAt(const FVector& Place) const
{
	for (const auto& [Id, Cabin] : Cabins)
		if (Cabin.At.TransformPosition(FVector(0, 0, Cabin.Height)).Equals(Place, 1)) return &Cabin;
	return nullptr;
}

TOptional<double> UMovingDoors::HeightOf(const FString& Id) const
{
	const FCabin* Cabin = Cabins.Find(Id);
	return Cabin ? Cabin->Height : TOptional<double>();
}

TOptional<FElevatorButton> UMovingDoors::ButtonAt(const FString& Id, const FVector& From, const FVector& Ahead) const
{
	FHitResult Hit;
	const auto IsAt = [&](const FVector& Button, double Radius)
	{
		// What the pointer hits is a little coarser than what is drawn, so the button can be a few cm behind it or stand out from it.
		return FMath::PointDistToLine(Button, Ahead, From) < Radius
			&& (Hit.GetComponent() || UPartSolids::Trace(*GetWorld(), Hit, From, From + Ahead * 2000)) && FVector::Dist(Hit.ImpactPoint, Button) < 30;
	};
	if (const FCabin* Cabin = Cabins.Find(Id))
	{
		for (const FFloor& Floor : Cabin->Floors)
			if (IsAt(Cabin->At.TransformPosition(Floor.Button + FVector(0, 0, Cabin->Height)), ButtonRadius)) return FElevatorButton{Id, Floor.Stop, Floor.Name};
		return {};
	}
	if (const FDoor* Door = Doors.Find(Id); Door && IsAt(Door->At.TransformPosition(CallButton), ButtonRadius * 1.2))
		for (const auto& [Elevator, Cabin] : Cabins)
			if (const FFloor* Floor = Cabin.FloorOf(Id)) return FElevatorButton{Elevator, Id, Floor->Name, true};
	return {};
}

void UMovingDoors::Press(const FElevatorButton& Button)
{
	FCabin* Cabin = Cabins.Find(Button.Elevator);
	const FFloor* Floor = Cabin ? Cabin->FloorOf(Button.Stop) : nullptr;
	if (!Floor) return;
	Sound(GetOwner()->GetActorLocation(), TEXT("Sfx_PElevator_Interact_SelectFloor"));
	const bool bStands = Cabin->Ride == ERide::Idle || Cabin->Ride == ERide::Waiting, bThere = FMath::IsNearlyEqual(Floor->Height, Cabin->Height, 1.0);
	// Its door opens in a moment.
	if (bThere && Cabin->Ride == ERide::Arrived) return;
	if (bThere && bStands)
	{
		Cabin->Ride = ERide::Waiting;
		Cabin->Left = OpensFor + WaitsFor;
	}
	else if (!Cabin->Asked.Contains(Button.Stop)) Cabin->Asked.Add(Button.Stop);
	// Once it is on its way to a floor, it goes there (wiki, Personnel Elevator).
	else if (!Button.bCalls && (bStands || Cabin->Next() != Floor)) Cabin->Asked.Remove(Button.Stop);
	Light(Button.Elevator, *Cabin);
}

void UMovingDoors::Light(const FString& Id, FCabin& Cabin)
{
	const FFloor* Next = Cabin.Ride == ERide::Waiting ? nullptr : Cabin.Next();
	const FString To = Next ? Next->Stop : FString();
	for (FFloor& Floor : Cabin.Floors)
	{
		// That the floor it comes from stays lit on the way is a guess: the headers say the game keeps it as the current one until then.
		const FLinearColor Now = Floor.Stop == To ? Goal : Cabin.Asked.Contains(Floor.Stop) ? Queued : Floor.Stop == Cabin.Stop ? Here : Idle;
		if (Floor.Draw == INDEX_NONE || Floor.Light == Now) continue;
		Floor.Light = Now;
		Drawn->Wear(Id, Floor.Draw, Signs->ButtonFaces(*Floor.Look, Now));
	}
}

void UMovingDoors::Show(const FString& Id, FCabin& Cabin)
{
	Light(Id, Cabin);
	const FTransform Up(FVector(0, 0, Cabin.Height));
	for (const auto& [Draw, Place] : Cabin.Draws) Drawn->Move(Id, Draw, Place * Up);
	if (Cabin.Solid.IsValid() && Cabin.Solid->Moving.Num() == 1) Cabin.Solid->Moving[0]->SetWorldTransform(Up * Cabin.At);
}

bool UMovingDoors::IsHeard(const FVector& Place) const
{
	// shortcut: full volume up to here and nothing beyond, until sounds have a place. The distance is a guess.
	return FVector::Dist(Place, GetOwner()->GetActorLocation()) < 2000;
}

void UMovingDoors::Sound(const FVector& Place, const TCHAR* Event) const
{
	UBuildSounds* Player = GetWorld()->GetSubsystem<UBuildSounds>();
	if (Player && IsHeard(Place)) Player->Play(Event);
}

void UMovingDoors::Ride(const FString& Id, FCabin& Cabin, float Seconds)
{
	const double Was = Cabin.Height;
	const ERide Before = Cabin.Ride;
	const FVector Place = Cabin.At.TransformPosition(FVector(0, 0, Was));
	Cabin.Left -= Seconds;
	switch (Cabin.Ride)
	{
	case ERide::Idle:
		if (Cabin.Asked.IsEmpty()) Cabin.Way = 0;
		else Cabin.Ride = ERide::Closing;
		break;
	case ERide::Closing:
		if (Algo::AnyOf(Doors, [&Place](const auto& Each) { return Each.Value.Kind->Slides > 0 && Each.Value.Moved > 0 && Each.Value.At.GetLocation().Equals(Place, 1); })) break;
		Cabin.Ride = ERide::Leaving;
		Cabin.Left = PauseToLeave;
		break;
	case ERide::Leaving:
		if (Cabin.Left <= 0) Cabin.Ride = ERide::Moving;
		break;
	case ERide::Moving:
	{
		const FFloor* To = Cabin.Next();
		if (To) Cabin.Height = FMath::FInterpConstantTo(Was, To->Height, double(Seconds), CabinSpeed);
		if (To && Cabin.Height != To->Height) break;
		if (To) Cabin.Stop = To->Stop;
		Cabin.Asked.Remove(Cabin.Stop);
		Cabin.Ride = ERide::Arrived;
		Cabin.Left = PauseToOpen;
		break;
	}
	case ERide::Arrived:
		if (Cabin.Left > 0) break;
		Cabin.Ride = ERide::Waiting;
		Cabin.Left = OpensFor + WaitsFor;
		break;
	case ERide::Waiting:
		if (Cabin.Left <= 0) Cabin.Ride = ERide::Idle;
	}
	// Once more after it stops, for the draws.
	const bool bMoved = Cabin.bMoves;
	Cabin.bMoves = Cabin.Height != Was;
	if (Cabin.bMoves || bMoved) Show(Id, Cabin);
	else if (Cabin.Ride != Before) Light(Id, Cabin);
	if (!Cabin.bMoves) return;
	// Who stands on its floor goes with it by themselves. The game takes along whoever is in it, also in the air.
	ACharacter* Player = Cast<ACharacter>(GetOwner());
	if (!Player || (Cabin.Solid.IsValid() && Cabin.Solid->Moving.Num() == 1 && Player->GetMovementBase() == Cabin.Solid->Moving[0].Get())) return;
	const FVector Away = (Cabin.At.InverseTransformPositionNoScale(Player->GetActorLocation()) - FVector(0, 0, Was + Inside.Z)).GetAbs();
	if (Away.X < Inside.X && Away.Y < Inside.Y && Away.Z < Inside.Z) Player->AddActorWorldOffset(Cabin.At.TransformVectorNoScale(FVector(0, 0, Cabin.Height - Was)));
}

void UMovingDoors::TickComponent(float Seconds, ELevelTick Type, FActorComponentTickFunction* Function)
{
	Super::TickComponent(Seconds, Type, Function);
	float Radius, Half;
	GetOwner()->GetSimpleCollisionCylinder(Radius, Half);
	for (auto It = Cabins.CreateIterator(); It; ++It)
		if (Drawn->Find(It.Key())) Ride(It.Key(), It.Value(), Seconds);
		else It.RemoveCurrent();
	// One sound for all cabins that move. The game has it only by the name of going up, so that it is for both ways is a guess.
	const bool bAny = Algo::AnyOf(Cabins, [this](const auto& Each) { return Each.Value.Ride == ERide::Moving && IsHeard(Each.Value.At.TransformPosition(FVector(0, 0, Each.Value.Height))); });
	if (bAny != bHums)
		if (UBuildSounds* Sounds = GetWorld()->GetSubsystem<UBuildSounds>()) Sounds->Play(bAny ? TEXT("Sfx_PElevator_MovingUp_Start") : TEXT("Sfx_PElevator_MovingUp_Stop"));
	bHums = bAny;
	// What is built on the floor of a cabin that rode away would hang in the shaft in the game. So the pointer goes through it then.
	const ADesignerPawn* Builder = Cast<ADesignerPawn>(GetOwner());
	const bool bBuilds = Builder && (Builder->GetHands().Get().Mode == EHands::Build || Builder->GetTools().IsCarrying());
	for (const auto& [Id, Cabin] : Cabins)
		if (Cabin.Solid.IsValid() && Cabin.Solid->Moving.Num() == 1)
			Cabin.Solid->Moving[0]->SetCollisionResponseToChannel(ECC_Visibility, bBuilds && !FMath::IsNearlyEqual(Cabin.Height, Cabin.Saved, 1.0) ? ECR_Ignore : ECR_Block);
	const FVector Player = GetOwner()->GetActorLocation();
	for (auto It = Doors.CreateIterator(); It; ++It)
	{
		FDoor& Door = It.Value();
		if (!Drawn->Find(It.Key()))
		{
			It.RemoveCurrent();
			continue;
		}
		const FVector Away = (Door.At.InverseTransformPositionNoScale(Player) - Door.Kind->Middle).GetAbs() - Door.Kind->Reach;
		const FCabin* Cabin = Door.Kind->Slides > 0 ? CabinAt(Door.At.GetLocation()) : nullptr;
		const bool bWaits = Cabin && Cabin->Ride == ERide::Waiting, bMay = Door.Kind->Slides == 0 || bWaits || (Cabin && Cabin->Ride == ERide::Idle);
		const bool bNear = bMay && Away.X < Radius && Away.Y < Radius && Away.Z < Half;
		Door.Left = bNear ? Door.Kind->Waits : bMay ? Door.Left - Seconds : 0;
		const float Open = Door.Stays.Get(bNear || bWaits || Door.Left > 0 ? 1 : 0);
		if (Door.Goal != Open)
			for (const TCHAR* Event : Open > 0 ? Door.Kind->Opens : Door.Kind->Closes) Sound(Door.At.GetLocation(), Event);
		Door.Goal = Open;
		// Once more after it stops, for the draws.
		const bool bMoved = Door.bMoves;
		Door.bMoves = Door.Moved != Open;
		if (!Door.bMoves && !bMoved) continue;
		Door.Moved = FMath::FInterpConstantTo(Door.Moved, Open, Seconds, Door.Kind->Rate);
		Show(It.Key(), Door);
	}
}

TOptional<float> UMovingDoors::OpenOf(const FString& Id) const
{
	const FDoor* Door = Doors.Find(Id);
	return Door ? Shown(*Door) : TOptional<float>();
}
