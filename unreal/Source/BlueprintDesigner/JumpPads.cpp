#include "JumpPads.h"

#include "BuildSounds.h"
#include "Components/PostProcessComponent.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "GameFramework/PlayerController.h"
#include "JumpArcs.h"

// The numbers are the game's own, from Build_JumpPadAdjustable and Build_LandingPad.

namespace
{
/** Half the box on a jump pad in which it throws whoever is there. */
const FVector Launcher(150, 150, 50);
/** Not again before the player is out of the box. */
constexpr double Again = 0.3;
/** The jelly of a landing pad stands on eight sides: how far those are from the middle, where it starts and ends, and the ball in which one sees green. */
constexpr double JellySide = 380, JellyBottom = 27, JellyTop = 469, EyesIn = 397;
const FVector EyesMiddle(0, 0, 172);
/** mDampeningFactor. That it is what is left of the speed after each sixtieth of a second is a guess. Then a fall from a jump pad ends after 2.5 m, and the jelly is 4.4 m high. */
constexpr double Dampening = 0.825, DampensPerSecond = 60;
}

UJumpPads::UJumpPads()
{
	PrimaryComponentTick.bCanEverTick = true;
	PrimaryComponentTick.TickGroup = TG_PrePhysics;
}

void UJumpPads::BeginPlay()
{
	Super::BeginPlay();
	CastChecked<ACharacter>(GetOwner())->GetCharacterMovement()->AddTickPrerequisiteComponent(this);
	Green = NewObject<UPostProcessComponent>(GetOwner());
	Green->bEnabled = false;
	Green->Priority = 2;
	Green->Settings.bOverride_SceneColorTint = true;
	Green->Settings.SceneColorTint = FLinearColor(0.171914f, 0.71f, 0.01065f);
	Green->RegisterComponent();
}

void UJumpPads::Add(const FJsonObject& Part, const FTransform& At)
{
	const FString Id = Part.GetStringField(TEXT("id"));
	if (const TOptional<FTransform> Launch = UJumpArcs::LaunchOf(Part, At)) Throws.Add(Id, *Launch);
	else if (Part.GetStringField(TEXT("type")).EndsWith(TEXT("Build_LandingPad_C"))) Catches.Add(Id, At);
}

void UJumpPads::TickComponent(float Seconds, ELevelTick Type, FActorComponentTickFunction* Function)
{
	Super::TickComponent(Seconds, Type, Function);
	ACharacter& Player = *CastChecked<ACharacter>(GetOwner());
	UCharacterMovementComponent& Movement = *Player.GetCharacterMovement();
	const APlayerController* Controller = Player.GetController<APlayerController>();
	float Radius, Half;
	Player.GetSimpleCollisionCylinder(Radius, Half);
	const FVector Middle = Player.GetActorLocation();
	const double Now = GetWorld()->GetTimeSeconds();
	UBuildSounds* Sounds = GetWorld()->GetSubsystem<UBuildSounds>();
	// That it leaves alone who flies is a guess. It would be in the way of building.
	const bool bFeels = Movement.IsFalling() || Movement.IsMovingOnGround();
	if (bFeels && Now - Thrown > Again)
		for (const auto& [Id, Launch] : Throws)
		{
			const auto Touches = [&, &Launch = Launch](double Up)
			{
				const FVector In = Launch.InverseTransformPositionNoScale(Middle + FVector(0, 0, Up));
				return FBox(-Launcher, Launcher).ComputeSquaredDistanceToPoint(In) < Radius * Radius;
			};
			if (!Touches(Radius - Half) && !Touches(0) && !Touches(Half - Radius)) continue;
			// Whoever it throws lands in the same place, however strongly gravity pulls them (CalculateLaunchVelocity in the headers). Gravity goes with the square of the time.
			FHitResult Hit;
			double Flight;
			const bool bLands = UJumpArcs::Fly(*GetWorld(), Launch, Hit, Flight);
			const double Faster = FMath::Sqrt(Movement.GravityScale);
			FVector Speed = Launch.GetUnitAxis(EAxis::Z) * UJumpArcs::LaunchSpeed * Faster;
			if (bLands && Flight > 0.1) Speed = (Hit.ImpactPoint - Middle + FVector(0, 0, Half)) * Faster / Flight - FVector(0, 0, Movement.GetGravityZ() * Flight / Faster / 2);
			Player.LaunchCharacter(Speed, true, true);
			Thrown = Now;
			// The game picks one of four sounds by a number up to 4 (JumpPad_RTPC). That it is the speed in 10 m/s is a guess.
			if (Sounds) Sounds->Play(TEXT("Play_F_Launch_JumpPad"), UJumpArcs::LaunchSpeed / 1000);
			break;
		}
	bool bGreen = false, bInJelly = false;
	for (const auto& [Id, At] : Catches)
	{
		const FVector In = At.InverseTransformPositionNoScale(Middle).GetAbs(), Eyes = Controller && Controller->PlayerCameraManager ? At.InverseTransformPositionNoScale(Controller->PlayerCameraManager->GetCameraLocation()) : FVector(MAX_dbl);
		bGreen |= FVector::DistSquared(Eyes, EyesMiddle) < EyesIn * EyesIn;
		const double Feet = At.InverseTransformPositionNoScale(Middle).Z - Half;
		if (FMath::Max(In.X, In.Y, (In.X + In.Y) * UE_DOUBLE_INV_SQRT_2) > JellySide || Feet > JellyTop || Feet + 2 * Half < JellyBottom) continue;
		bInJelly = true;
		if (Movement.IsFalling()) Movement.Velocity *= FMath::Pow(Dampening, Seconds * DampensPerSecond);
	}
	Green->bEnabled = bGreen;
	if (bInJelly == bWasInJelly) return;
	bWasInJelly = bInJelly;
	if (!Sounds) return;
	Sounds->Play(bInJelly ? TEXT("Play_B_FactoryTraversal_Jelly_Inside") : TEXT("Stop_B_FactoryTraversal_Jelly_Inside"));
	if (!bInJelly) Sounds->Play(TEXT("Play_B_FactoryTraversal_Jelly_Inside_ExitBlob"));
}
