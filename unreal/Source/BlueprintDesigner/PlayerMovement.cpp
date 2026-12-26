#include "PlayerMovement.h"

#include "Components/CapsuleComponent.h"
#include "Curves/RichCurve.h"
#include "Engine/OverlapResult.h"
#include "Engine/World.h"
#include "GameFramework/Character.h"
#include "PartSolids.h"

// The numbers are the game's own, from its player, version 1.2.6. Speeds are in cm/s.

namespace
{
constexpr float WalkSpeed = 500, SprintSpeed = 900, CrouchSpeed = 240;
constexpr float FlySpeed = 1400, FlySprintSpeed = 2777, ClimbSpeed = 1400, ClimbSprintSpeed = 2400;
/** Sprinting is only for moving ahead: the least cosine between the movement and the view. */
constexpr float SprintAhead = 0.2f;
/** The angles between the view and a ladder, in degrees: the most to take hold of it, and to stay on it. */
constexpr float GrabAngle = 20, HoldAngle = 70;
constexpr float LadderSpeed = 500, LadderHop = 300;
/** The jump out of a slide: how much higher and faster than otherwise, at most this fast, and how long after the slide it still counts. */
constexpr float BoostUp = 1.5f, BoostAhead = 1.3f, BoostLimit = 3333.3f, BoostWindow = 0.15f;
/** The angle between the way of a slide and straight down, in radians. A quarter turn is level, and more is uphill. */
constexpr float MostSlideAngle = 1.7f;

struct FCurveKey { float Time, Value, Arrive, Leave; };
FRichCurve MakeCurve(std::initializer_list<FCurveKey> Keys)
{
	FRichCurve Curve;
	for (const FCurveKey& Key : Keys)
	{
		FRichCurveKey& Added = Curve.GetKey(Curve.AddKey(Key.Time, Key.Value));
		Added.InterpMode = RCIM_Cubic;
		Added.TangentMode = RCTM_User;
		Added.ArriveTangent = Key.Arrive;
		Added.LeaveTangent = Key.Leave;
	}
	return Curve;
}
/** The game's SlideCurve: the speed of a slide by its seconds, as a part of the sprint's. */
const FRichCurve SlideCurve = MakeCurve({{0, 1.0596527f, 0, 0}, {0.19724357f, 1.1574357f, 0.07438171f, 0.07438397f}, {0.83874303f, 0.94345456f, -0.6513983f, -0.6513945f}, {1.3055652f, 0.45085067f, -0.56194013f, -0.56194603f}, {2.3624215f, -0.002879858f, 0, 0}});
/** The game's SlopeCurveMultiplier by the angle above. That it is how fast those seconds pass is a guess: it is 1 on level ground, and down a slope it gets below 0. */
const FRichCurve SlopeCurve = MakeCurve({{0.93395203f, -0.6063789f, 0, 0}, {1.3440257f, 0.08898932f, 3.9090188f, 3.909012f}, {1.4879351f, 0.85663176f, 4.37822f, 4.378212f}, {1.57f, 1, 0.14990754f, 1.0593737f}});
}

UPlayerMovement::UPlayerMovement()
{
	GravityScale = 1.2f;
	MaxStepHeight = 50;
	JumpZVelocity = 500;
	SetWalkableFloorAngle(45);
	MaxWalkSpeed = WalkSpeed;
	MaxWalkSpeedCrouched = CrouchSpeed;
	MaxFlySpeed = FlySpeed;
	MaxAcceleration = 10000;
	// How the game stops in the air isn't in its files. This stops as fast as it starts.
	BrakingDecelerationFlying = 10000;
	AirControl = 0.15f;
	SetCrouchedHalfHeight(64);
	bCanWalkOffLedgesWhenCrouching = true;
	bEnablePhysicsInteraction = false;
	NavAgentProps.bCanCrouch = true;
}

float UPlayerMovement::GetMaxSpeed() const
{
	if (!bSprint || IsCrouching()) return Super::GetMaxSpeed();
	if (IsFlying()) return FlySprintSpeed;
	return IsAhead() && (IsMovingOnGround() || IsFalling()) ? SprintSpeed : Super::GetMaxSpeed();
}

bool UPlayerMovement::IsAhead() const
{
	return (Acceleration.GetSafeNormal2D() | CharacterOwner->GetActorForwardVector()) >= SprintAhead;
}

void UPlayerMovement::UpdateSlide(float DeltaTime)
{
	const double Speed = Velocity.Size2D();
	bool bGoes = bWantsToCrouch && IsMovingOnGround() && (bSliding ? Speed >= CrouchSpeed : bSprint && IsAhead() && Speed > WalkSpeed);
	if (bGoes)
	{
		const FVector Up = CurrentFloor.HitResult.ImpactNormal;
		const FVector Way = FVector::VectorPlaneProject(Velocity.GetSafeNormal2D(), Up).GetSafeNormal();
		const float Angle = FMath::Acos(-Way.Z);
		bGoes = Angle <= MostSlideAngle;
		SlideTime = bSliding ? FMath::Max(0.f, SlideTime + DeltaTime * SlopeCurve.Eval(Angle)) : 0;
	}
	if (bSliding && !bGoes) SlideEnded = GetWorld()->GetTimeSeconds();
	bSliding = bGoes;
}

bool UPlayerMovement::JumpFromSlide()
{
	if (!IsMovingOnGround() || (!bSliding && (SlideEnded < 0 || GetWorld()->GetTimeSeconds() - SlideEnded > BoostWindow))) return false;
	Velocity = (Velocity * BoostAhead).GetClampedToMaxSize2D(BoostLimit);
	Velocity.Z = JumpZVelocity * BoostUp;
	bSliding = false;
	SlideEnded = -1;
	SetMovementMode(MOVE_Falling);
	return true;
}

FVector UPlayerMovement::GetCarry() const
{
	// The floor is already forgotten when the player leaves it, and this isn't.
	const USolidPart* Belt = Cast<USolidPart>(CharacterOwner->GetMovementBase());
	return Belt ? Belt->CarryAt(GetActorFeetLocation()) : FVector::ZeroVector;
}

void UPlayerMovement::MaybeUpdateBasedMovement(float DeltaTime)
{
	Super::MaybeUpdateBasedMovement(DeltaTime);
	const FVector Carry = IsMovingOnGround() ? GetCarry() : FVector::ZeroVector;
	if (Carry.IsZero()) return;
	FHitResult Hit;
	SafeMoveUpdatedComponent(Carry * DeltaTime, UpdatedComponent->GetComponentQuat(), true, Hit);
	if (Hit.IsValidBlockingHit()) SlideAlongSurface(Carry * DeltaTime, 1 - Hit.Time, Hit.Normal, Hit, false);
	bForceNextFloorCheck = true;
}

FVector UPlayerMovement::GetImpartedMovementBaseVelocity() const
{
	return Super::GetImpartedMovementBaseVelocity() + GetCarry();
}

FVector UPlayerMovement::FindLadder(float Angle) const
{
	const UCapsuleComponent& Body = *CharacterOwner->GetCapsuleComponent();
	const FVector Look = FRotator(0, CharacterOwner->GetControlRotation().Yaw, 0).Vector();
	TArray<FOverlapResult> Found;
	GetWorld()->OverlapMultiByChannel(Found, Body.GetComponentLocation(), Body.GetComponentQuat(), ECC_Pawn, Body.GetCollisionShape());
	for (const FOverlapResult& Overlap : Found)
		if (const ULadderZone* Ladder = Cast<ULadderZone>(Overlap.GetComponent()))
			if (const FVector To = Ladder->GetForwardVector().GetSafeNormal2D(); (To | Look) > FMath::Cos(FMath::DegreesToRadians(Angle))) return To;
	return FVector::ZeroVector;
}

void UPlayerMovement::UpdateCharacterStateBeforeMovement(float DeltaTime)
{
	UpdateSlide(DeltaTime);
	Super::UpdateCharacterStateBeforeMovement(DeltaTime);
	if (MovementMode == MOVE_Custom)
	{
		Wall = FindLadder(HoldAngle);
		if (Wall.IsZero()) SetMovementMode(MOVE_Falling);
	}
	else if (bHopped) bHopped = IsFalling() && !FindLadder(180).IsZero();
	else if ((IsMovingOnGround() || IsFalling()) && !Acceleration.IsZero())
	{
		Wall = FindLadder(GrabAngle);
		if ((Wall | Acceleration.GetSafeNormal2D()) > FMath::Cos(FMath::DegreesToRadians(GrabAngle))) SetMovementMode(MOVE_Custom);
	}
}

void UPlayerMovement::PhysCustom(float DeltaTime, int32 Iterations)
{
	// Ahead is up, and back is down.
	Velocity = FVector(0, 0, FMath::Clamp((Wall | Acceleration) / MaxAcceleration, -1.0, 1.0) * LadderSpeed);
	FHitResult Hit;
	// The zone starts well before the rungs, so the player is drawn in to them. How fast is a guess.
	SafeMoveUpdatedComponent(Wall * LadderHop * DeltaTime, UpdatedComponent->GetComponentQuat(), true, Hit);
	SafeMoveUpdatedComponent(Velocity * DeltaTime, UpdatedComponent->GetComponentQuat(), true, Hit);
	if (Hit.IsValidBlockingHit() && Velocity.Z < 0) SetMovementMode(MOVE_Walking);
}

bool UPlayerMovement::LeaveLadder()
{
	if (MovementMode != MOVE_Custom) return false;
	Velocity = -Wall * LadderHop;
	bHopped = true;
	SetMovementMode(MOVE_Falling);
	return true;
}

void UPlayerMovement::CalcVelocity(float DeltaTime, float Friction, bool bFluid, float BrakingDeceleration)
{
	if (bSliding && IsMovingOnGround())
	{
		// The keys don't steer it.
		Velocity = Velocity.GetSafeNormal2D() * SprintSpeed * SlideCurve.Eval(SlideTime);
		Acceleration = FVector::ZeroVector;
		return;
	}
	if (!IsFlying()) return Super::CalcVelocity(DeltaTime, Friction, bFluid, BrakingDeceleration);
	// Climbing has a speed of its own, on top of the speed ahead.
	const float Up = Velocity.Z;
	Velocity.Z = Acceleration.Z = 0;
	Super::CalcVelocity(DeltaTime, Friction, bFluid, BrakingDeceleration);
	Velocity.Z = FMath::FInterpConstantTo(Up, Climb * (bSprint ? ClimbSprintSpeed : ClimbSpeed), DeltaTime, MaxAcceleration);
}
