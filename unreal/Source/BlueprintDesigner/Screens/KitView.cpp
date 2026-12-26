#include "KitView.h"

#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "DesignerPawn.h"
#include "DesignerRoom.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "PartSolids.h"
#include "PartView.h"
#include "ProceduralMeshComponent.h"

namespace
{
/** From side to side, in degrees. Less than the player's, so that a long piece looks less bent. */
constexpr float FieldOfView = 55;
}

void FKitView::Open()
{
	APlayerController* Player = Pawn.GetController<APlayerController>();
	Camera = Pawn.GetWorld()->SpawnActor<ACameraActor>();
	Camera->GetCameraComponent()->SetConstraintAspectRatio(false);
	Camera->GetCameraComponent()->SetFieldOfView(FieldOfView);
	Player->SetViewTarget(Camera.Get());
	Stood = Pawn.GetActorLocation();
	Room = Pawn.GetRoomSize();
	Near = 1;
	Around = FBox(ForceInit);
	for (const auto& [Id, Part] : Pawn.GetParts().All()) Around += Part.Shape->Bounds.GetBox();
	if (!Around.IsValid) Around = FBox(FVector(-Room.X / 2, -Room.Y / 2, 0), FVector(Room.X / 2, Room.Y / 2, Room.Z / 2));
	Middle = Around.GetCenter();
	Reach = Around.GetExtent().Size();
	// What is in hand would stay in the air.
	Pawn.GetHands().PutAway({}, 0);
}

void FKitView::Close()
{
	if (!Camera.IsValid()) return;
	TakeAway();
	SetHidden(false);
	SetRoom(Pawn.GetRoomSize());
	// A larger or smaller designer may have pushed the player.
	Pawn.SetActorLocation(Stood);
	if (APlayerController* Player = Pawn.GetController<APlayerController>()) Player->SetViewTarget(&Pawn);
	Camera->Destroy();
}

void FKitView::Show(const FJsonObject& Piece)
{
	UPartView& Parts = Pawn.GetParts();
	if (!Camera.IsValid()) return Parts.LearnShapes(Piece);
	Clear();
	const TArray<TSharedPtr<FJsonValue>>& Side = Piece.GetArrayField(TEXT("room"));
	SetRoom(FVector(Side[0]->AsNumber(), Side[1]->AsNumber(), Side[2]->AsNumber()));

	FBox Its = Draw(Piece);
	// One that goes down starts on the floor, which would hide the rest of it.
	if (Its.IsValid && Its.Min.Z < -10)
	{
		TakeAway();
		for (const TSharedPtr<FJsonValue>& Value : Piece.GetArrayField(TEXT("added")))
		{
			TArray<TSharedPtr<FJsonValue>> At = Value->AsObject()->GetArrayField(TEXT("at"));
			At[2] = MakeShared<FJsonValueNumber>(At[2]->AsNumber() - Its.Min.Z);
			Value->AsObject()->SetArrayField(TEXT("at"), At);
		}
		Its = Draw(Piece);
	}
	if (Its.IsValid) Around = Its;
}

FBox FKitView::Draw(const FJsonObject& Piece)
{
	UPartView& Parts = Pawn.GetParts();
	Parts.Apply(Piece);
	FBox Its(ForceInit);
	for (const TSharedPtr<FJsonValue>& Value : Piece.GetArrayField(TEXT("added")))
	{
		const FString& Id = Ids.Add_GetRef(Value->AsObject()->GetStringField(TEXT("id")));
		const FShownPart* Part = Parts.All().Find(Id);
		if (!Part) continue;
		Its += Part->Shape->Bounds.GetBox();
		// The player still stands somewhere in there.
		Part->Shape->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		if (!Part->Solid) continue;
		Part->Solid->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		for (USolidPart* Moving : Part->Solid->Moving) Moving->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	}
	return Its;
}

void FKitView::Clear()
{
	if (!Camera.IsValid()) return;
	TakeAway();
	SetHidden(true);
}

void FKitView::TakeAway()
{
	TArray<TSharedPtr<FJsonValue>> Removed;
	for (const FString& Id : Ids) Removed.Add(MakeShared<FJsonValueString>(Id));
	Ids.Empty();
	FJsonObject Change;
	Change.SetStringField(TEXT("is"), TEXT("kitPiece"));
	Change.SetObjectField(TEXT("shapes"), MakeShared<FJsonObject>());
	Change.SetArrayField(TEXT("added"), {});
	Change.SetArrayField(TEXT("removed"), Removed);
	Pawn.GetParts().Apply(Change);
}

void FKitView::SetHidden(bool bHide)
{
	if (bHidden == bHide) return;
	bHidden = bHide;
	for (const auto& [Id, Part] : Pawn.GetParts().All()) Pawn.GetParts().SetHidden(Id, bHide);
}

void FKitView::SetRoom(const FVector& Size)
{
	if (Room == Size) return;
	Room = Size;
	Pawn.GetRoom().SetSize(Size, Pawn.GetParts());
}

void FKitView::Turn(double Yaw, double Pitch)
{
	From.Yaw = FRotator::NormalizeAxis(From.Yaw + Yaw);
	// Never from under the ground.
	From.Pitch = FMath::Clamp(From.Pitch + Pitch, -89.0, -4.0);
}

void FKitView::Zoom(float Steps)
{
	Near = FMath::Clamp(Near * FMath::Pow(0.88f, Steps), 0.12f, 3.f);
}

void FKitView::Look(float Behind, float DeltaSeconds)
{
	if (!Camera.IsValid()) return;
	constexpr float Speed = 10;
	Middle = FMath::VInterpTo(Middle, Around.GetCenter(), DeltaSeconds, Speed);
	Reach = FMath::FInterpTo(Reach, Around.GetExtent().Size(), DeltaSeconds, Speed);
	FVector2D Size(16, 9);
	Pawn.GetWorld()->GetGameViewport()->GetViewportSize(Size);
	// Half the picture, one unit ahead.
	const double Wide = FMath::Tan(FMath::DegreesToRadians(FieldOfView / 2)), High = Wide * Size.Y / FMath::Max(1.0, Size.X);
	const double Far = Reach / FMath::Sin(FMath::Atan(FMath::Min(Wide * (1 - Behind), High))) * Near;
	const FRotationMatrix Way(From);
	// It is in the middle of what the panel leaves free, and a little above the words below it.
	const FVector Eye = Middle - Far * (Way.GetUnitAxis(EAxis::X) + Way.GetUnitAxis(EAxis::Y) * Wide * Behind + Way.GetUnitAxis(EAxis::Z) * High * 0.12);
	Camera->SetActorLocationAndRotation(FVector(Eye.X, Eye.Y, FMath::Max(Eye.Z, 0)), From);
}
