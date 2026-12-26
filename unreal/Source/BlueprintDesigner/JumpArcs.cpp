#include "JumpArcs.h"

#include "Engine/StaticMesh.h"
#include "Engine/World.h"

// The numbers are the game's own, from its jump pad and the hologram of it.

namespace
{
constexpr double Gravity = 980;
/** An arrow starts every 4.5 m. It is 21 m long and points along X, so this makes it 4.2 m. */
constexpr double Every = 450, OverLanding = 430;
const FVector ArrowSize(0.2, 1, 1), Hinge(0, 154, 69), Middle(0, -150, 50);
/** Long enough for the highest one to come down again, and then some. */
constexpr double Step = 1. / 30, Longest = 10;
}

TOptional<FTransform> UJumpArcs::LaunchOf(const FJsonObject& Part, const FTransform& At)
{
	const TArray<TSharedPtr<FJsonValue>>* Turn = nullptr;
	if (!Part.GetStringField(TEXT("type")).EndsWith(TEXT("Build_JumpPadAdjustable_C")) || !Part.TryGetArrayField(TEXT("turn"), Turn) || Turn->Num() != 3) return {};
	const FQuat Tilt = FRotator((*Turn)[0]->AsNumber(), (*Turn)[1]->AsNumber(), (*Turn)[2]->AsNumber()).Quaternion();
	return FTransform(Tilt, Hinge + Tilt.RotateVector(Middle)) * At;
}

bool UJumpArcs::Shows(const FString& Type)
{
	return Type.EndsWith(TEXT("Build_JumpPadAdjustable_C")) || Type.EndsWith(TEXT("Build_LandingPad_C"));
}

bool UJumpArcs::Fly(const UWorld& World, const FTransform& Launch, FHitResult& Hit, double& Seconds, TFunctionRef<void(const FVector&)> Tell)
{
	FVector At = Launch.GetLocation(), Speed = Launch.GetUnitAxis(EAxis::Z) * LaunchSpeed;
	for (Seconds = 0; Seconds < Longest; Seconds += Step)
	{
		const FVector To = At + Speed * Step - FVector(0, 0, Gravity * Step * Step / 2);
		// The pad itself is still around the start.
		const bool bAway = Speed.Z < 0 || FVector::Dist(At, Launch.GetLocation()) > 300;
		if (bAway && World.LineTraceSingleByChannel(Hit, At, To, ECC_Visibility))
		{
			Seconds += Step * Hit.Time;
			Tell(Hit.ImpactPoint);
			return true;
		}
		Tell(To);
		At = To;
		Speed.Z -= Gravity * Step;
	}
	return false;
}

void UJumpArcs::Show(const TArray<FTransform>& Launches, UStaticMesh* Arrow, UMaterialInterface* Paint)
{
	Landing.Reset();
	ClearInstances();
	if (Launches.IsEmpty()) return;
	TArray<FTransform> Arrows;
	for (const FTransform& Launch : Launches)
	{
		const FVector Side = Launch.GetUnitAxis(EAxis::X);
		// The last place that was told, how far along the way it is, and where the next arrow starts.
		FVector Last = Launch.GetLocation();
		double Along = 0;
		TArray<FVector> Starts;
		FHitResult Hit;
		double Seconds;
		const bool bLands = Fly(*GetWorld(), Launch, Hit, Seconds, [&](const FVector& To)
		{
			const double Length = FVector::Dist(Last, To);
			while (Along + Length >= Starts.Num() * Every) Starts.Add(FMath::Lerp(Last, To, Length > 0 ? (Starts.Num() * Every - Along) / Length : 0));
			Along += Length;
			Last = To;
		});
		// Each points to where the next one starts, which bends the row along the way. The game bends the arrows themselves.
		for (int32 I = 1; I + 1 < Starts.Num(); ++I) Arrows.Emplace(FRotationMatrix::MakeFromXY(Starts[I + 1] - Starts[I], Side).ToQuat(), Starts[I], ArrowSize);
		if (!bLands) continue;
		if (!Landing) Landing = Hit.ImpactPoint;
		Arrows.Emplace(FRotationMatrix::MakeFromXY(-FVector::UpVector, Side).ToQuat(), Hit.ImpactPoint + FVector(0, 0, OverLanding), ArrowSize);
	}
	if (!Arrow) return;
	if (!IsRegistered())
	{
		SetStaticMesh(Arrow);
		SetCollisionEnabled(ECollisionEnabled::NoCollision);
		SetCastShadow(false);
		RegisterComponent();
	}
	for (int32 Slot = 0; Slot < GetNumMaterials(); ++Slot) SetMaterial(Slot, Paint);
	AddInstances(Arrows, false, true);
}
