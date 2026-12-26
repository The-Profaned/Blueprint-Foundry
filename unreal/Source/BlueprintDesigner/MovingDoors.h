#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "MovingDoors.generated.h"

class UPartInstances;
class USignPictures;
class USolidPart;

/** The button of an elevator that the player looks at. */
struct FElevatorButton
{
	FString Elevator, Stop, Floor;
	/** The one outside, beside the door of a stop. */
	bool bCalls = false;
};

/** Opens doors for the player, and moves them when they are set to stay open or closed. Elevators carry the player from floor to floor. */
UCLASS()
class UMovingDoors : public UActorComponent
{
	GENERATED_BODY()

public:
	UMovingDoors();
	virtual void BeginPlay() override;
	virtual void TickComponent(float Seconds, ELevelTick Type, FActorComponentTickFunction* Function) override;

	/** Takes over a part that Instances draws, if it has a door or a cabin. One that was here before goes on from where it is. Solid can be null. */
	void Add(const FJsonObject& Part, const FTransform& At, UPartInstances& Instances, USolidPart* Solid);
	void Clear() { Doors.Empty(); Cabins.Empty(); }
	/** From 0 to 1. Unset without such a door, for the checks. */
	TOptional<float> OpenOf(const FString& Id) const;

	/** The button in the middle of this view, on the elevator or stop with this id. */
	TOptional<FElevatorButton> ButtonAt(const FString& Id, const FVector& From, const FVector& Ahead) const;
	/** Sends the cabin to that floor. A floor where it was going to stop later is taken back. */
	void Press(const FElevatorButton& Button);
	/** Where the cabin's floor is, for the checks. Unset without this elevator. */
	TOptional<double> HeightOf(const FString& Id) const;

	/** Draws the buttons in the cabin. */
	UPROPERTY()
	TObjectPtr<USignPictures> Signs;

private:
	struct FKind;
	static const FKind* KindOf(const FString& Type);
	struct FDoor
	{
		const FKind* Kind = nullptr;
		FTransform At;
		/** The draws that are its halves, and where they are while it is closed. */
		TArray<TPair<int32, FTransform>> Halves;
		TWeakObjectPtr<USolidPart> Solid;
		/** Set for one that stays as it is. */
		TOptional<float> Stays;
		/** How far it has moved, from 0 to 1, in even steps. */
		float Moved = 0;
		/** For how many seconds it stays open, after the player went away. */
		float Left = 0;
		/** Where it is moving to, or stands. */
		float Goal = 0;
		bool bMoves = false;
	};
	static float Shown(const FDoor& Door);
	void Show(const FString& Id, const FDoor& Door);

	struct FFloor
	{
		FString Stop, Name;
		/** Of the cabin when it is there, in the elevator's own space. */
		double Height = 0;
		/** Where its button is while the cabin is at the bottom. */
		FVector Button;
		int32 Draw = INDEX_NONE;
		TSharedPtr<FJsonObject> Look;
		FLinearColor Light = FLinearColor::White;
	};
	/** The first two are those in which its door may be open, or opens for who comes near. */
	enum class ERide { Idle, Waiting, Closing, Leaving, Moving, Arrived };
	struct FCabin
	{
		FTransform At;
		TWeakObjectPtr<USolidPart> Solid;
		/** The draws that go with it, and where they are while it is at the bottom. */
		TArray<TPair<int32, FTransform>> Draws;
		TArray<FFloor> Floors;
		/** The stops it still goes to. */
		TArray<FString> Asked;
		/** The stop where it was last. */
		FString Stop;
		double Height = 0;
		/** Where the file has it, which a ride doesn't change. */
		double Saved = 0;
		/** 1 on the way up and -1 down, for as long as it has a stop to go to. */
		int32 Way = 0;
		ERide Ride = ERide::Idle;
		/** Until the ride goes on, in seconds. */
		float Left = 0;
		bool bMoves = false;

		const FFloor* FloorOf(const FString& Id) const { return Floors.FindByPredicate([&Id](const FFloor& Each) { return Each.Stop == Id; }); }
		/** Where it goes next: to the nearest stop ahead, and only after the last one there does it turn around. */
		const FFloor* Next();
	};
	void AddCabin(const FString& Id, const FJsonObject& Piece, const FJsonObject& Part, const FTransform& At, USolidPart* Solid);
	void Ride(const FString& Id, FCabin& Cabin, float Seconds);
	void Show(const FString& Id, FCabin& Cabin);
	void Light(const FString& Id, FCabin& Cabin);
	/** Plays one of the game's sounds for the elevator, if the player is near. */
	void Sound(const FVector& Place, const TCHAR* Event) const;
	bool IsHeard(const FVector& Place) const;
	/** The cabin that is at this stop. */
	const FCabin* CabinAt(const FVector& Place) const;

	TMap<FString, FDoor> Doors;
	TMap<FString, FCabin> Cabins;
	/** Whether the sound of a moving cabin is on. */
	bool bHums = false;
	UPROPERTY()
	TObjectPtr<UPartInstances> Drawn;
};
