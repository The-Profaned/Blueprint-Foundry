#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "TubeRide.generated.h"

class ADesignerPawn;
class UCharacterMovementComponent;
class UStaticMeshComponent;

/** Takes the player through hypertubes: in at an entrance, and out at an end that leads nowhere. The helper knows the ways. */
UCLASS()
class UTubeRide : public UActorComponent
{
	GENERATED_BODY()

public:
	UTubeRide();
	virtual void BeginPlay() override;
	virtual void TickComponent(float Seconds, ELevelTick Type, FActorComponentTickFunction* Function) override;

	/** Takes over a part as the helper lists it, if it is an entrance. */
	void Add(const FJsonObject& Part, const FTransform& At);
	void Remove(const FString& Id) { Entrances.Remove(Id); bKnown = false; }
	/** Whether a junction or branch is near ahead, where the player can go on in more than one way. */
	bool CanSwitch() const { return Ahead.IsSet(); }
	/** Takes the next one of those ways. */
	void Switch();
	/** What points out the way that is taken. */
	UPROPERTY()
	TObjectPtr<UStaticMesh> Arrow;

private:
	/** One end of a way: its number, and 0 or 1. */
	using FEnd = TPair<int32, int32>;
	struct FWay
	{
		TArray<FVector> Points;
		/** How far along the way each point is. */
		TArray<double> Along;
		/** Where the player can go on from each end, the usual one first. */
		TArray<FEnd> On[2];

		double Length() const { return Along.Last(); }
		FVector PlaceAt(double Distance) const;
		/** The way it goes there, from end 0 to end 1. */
		FVector HeadingAt(double Distance) const;
	};
	/** The way out of an end, and where that is. */
	FTransform OutOf(const FEnd& End) const;
	/** Where the player goes on from an end. Unset at the way out. */
	const FEnd* OnFrom(const FEnd& End) const;

	void Hear(const FJsonObject& Reply);
	void LookForEntrance(const UCharacterMovementComponent& Movement);
	void Enter(const FString& Id);
	void Ride(double Seconds);
	void LookAhead();
	void Leave();
	void Stop();
	void Play(const TCHAR* Event) const;

	TMap<FString, FTransform> Entrances;
	/** Those that the player is in front of. */
	TSet<FString> Inside;
	/** The one that the player goes into when the helper has told the ways. */
	FString Asked;
	/** The one that the player last came out of, and when. */
	FString Left;
	double LeftAt = -1;

	TArray<FWay> Ways;
	/** Where the player gets in, by the id of the entrance. */
	TMap<FString, FEnd> Starts;
	/** Whether the ways are those of the blueprint as it is now. */
	bool bKnown = false;
	/** Which of the ways the player takes from an end, where there are more. */
	TMap<FEnd, int32> Chosen;
	/** The next end from which there is more than one way. */
	TOptional<FEnd> Ahead;
	bool bRides = false;
	int32 Way = 0;
	/** How far along the way the player is, and how fast, which is below 0 on the way to end 0. */
	double At = 0, Speed = 0;
	/** The slope doesn't make the player slower than this. */
	double Least = 0;
	/** From the middle of the tube to the player, who is drawn in there. */
	FVector Aside = FVector::ZeroVector;
	FVector Heading = FVector::ForwardVector;
	UPROPERTY()
	TObjectPtr<UStaticMeshComponent> Pointer;
	UPROPERTY()
	TObjectPtr<ADesignerPawn> Pawn;
};
