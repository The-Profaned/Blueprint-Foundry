#pragma once

#include "CoreMinimal.h"
#include "GameFramework/CharacterMovementComponent.h"
#include "PlayerMovement.generated.h"

/** Walking, sprinting, crouching, sliding, jumping and the game's flight mode, with the game's own numbers. */
UCLASS()
class UPlayerMovement : public UCharacterMovementComponent
{
	GENERATED_BODY()

public:
	UPlayerMovement();
	virtual float GetMaxSpeed() const override;
	virtual void UpdateCharacterStateBeforeMovement(float DeltaTime) override;
	virtual void PhysCustom(float DeltaTime, int32 Iterations) override;
	virtual void MaybeUpdateBasedMovement(float DeltaTime) override;
	virtual FVector GetImpartedMovementBaseVelocity() const override;
	virtual void CalcVelocity(float DeltaTime, float Friction, bool bFluid, float BrakingDeceleration) override;
	void SetFlying(bool bFly) { SetMovementMode(bFly ? MOVE_Flying : MOVE_Falling); }

	/** Hops off the ladder. False if the player isn't on one. */
	bool LeaveLadder();
	/** The longer jump out of a slide. False if the player isn't in one, or just was. */
	bool JumpFromSlide();
	bool IsSliding() const { return bSliding; }

	bool bSprint = false;
	/** From -1, down, to 1, up. Only for flying. */
	float Climb = 0;

private:
	/** Starts, goes on with or ends a slide. */
	void UpdateSlide(float DeltaTime);
	/** Whether the player moves ahead, which sprinting is only for. */
	bool IsAhead() const;
	/** How the belt under the player moves them. */
	FVector GetCarry() const;
	bool bSliding = false;
	/** Seconds along the slide's curve, which pass faster or slower on slopes, and when the last one ended. */
	float SlideTime = 0;
	double SlideEnded = -1;
	/** The way to the wall behind a ladder within reach, if the player looks there within this many degrees. Zero without one. */
	FVector FindLadder(float Angle) const;
	/** The way to the wall behind the ladder that the player is on. */
	FVector Wall = FVector::ZeroVector;
	/** Hopped off a ladder, and not away from it yet. */
	bool bHopped = false;
};
