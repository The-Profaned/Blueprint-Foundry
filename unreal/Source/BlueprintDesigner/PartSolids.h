#pragma once

#include "Components/BoxComponent.h"
#include "Components/PrimitiveComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "PartSolids.generated.h"

class UBodySetup;
class UCapsuleComponent;

/** Where the player can climb. Its X goes to the wall behind the ladder. */
UCLASS()
class ULadderZone : public UBoxComponent
{
	GENERATED_BODY()
};

/** What stops the player at one part, and what the pointer hits. */
UCLASS()
class USolidPart : public UPrimitiveComponent
{
	GENERATED_BODY()

public:
	virtual UBodySetup* GetBodySetup() override { return Body; }
	virtual FBoxSphereBounds CalcBounds(const FTransform& LocalToWorld) const override;
	virtual void OnComponentDestroyed(bool bDestroyingHierarchy) override;

	UPROPERTY()
	TObjectPtr<UBodySetup> Body;
	UPROPERTY()
	TArray<TObjectPtr<ULadderZone>> Ladders;
	/** What of it moves, and stops the player where it is: the halves of a door, in the order in which the game's part has them, or an elevator's cabin. */
	UPROPERTY()
	TArray<TObjectPtr<USolidPart>> Moving;
	/** How a belt moves the player at a place in the world. Zero for other parts. */
	FVector CarryAt(const FVector& Place) const;
	/** Points along a belt, in its own space, and its speed. */
	TArray<FVector> Path;
	double Speed = 0;
	/** Its door stands open for the player, so the pointer would go through it. */
	bool bOpenDoor = false;
};

/** Makes parts solid, with the boxes and hulls that the person's own game has for them. They come from hits.json, which docs/look-and-feel.md describes. */
UCLASS()
class UPartSolids : public UObject
{
	GENERATED_BODY()

public:
	/** Without the file, the player passes through every part. */
	void Open(const FString& Folder);
	/** For a part as the helper lists it. Null if nothing of it stops the player. */
	USolidPart* Make(const FJsonObject& Part, const FTransform& At);
	/** What the pointer hits first. A part that the eye is in doesn't count. */
	static bool Trace(const UWorld& World, FHitResult& Hit, const FVector& From, const FVector& To);
	/** The way the surface faces where the pointer, which looks along Ahead, met it. */
	static FVector Facing(const UWorld& World, const FHitResult& Hit, const FVector& Ahead);
	/** Lets the player walk out of whatever closed around them, such as a part placed where they stand. For every tick, before they move. */
	static void LetOut(UCapsuleComponent& Player);
	/** Whether a mesh is half of a door that moves. The doors in walls are one mesh, which their material moves. */
	static bool IsHalf(const FString& Mesh) { return Mesh.Contains(TEXT("SM_Elevator_Door_")); }
	/** Whether a piece of a part, as the helper lists it, is an elevator's cabin. */
	static bool IsCabin(const FJsonObject& Piece) { return Piece.GetStringField(TEXT("model")).Contains(TEXT("mElevatorCabinClass")); }

private:
	USolidPart* MakeSolid(UBodySetup* Body, const FTransform& At);
	void AddLadders(const FString& Name, const FTransform& At, USolidPart& Into);
	/** Adds a mesh's boxes and hulls to a body. */
	void Add(const FString& Mesh, const FMatrix& At, UBodySetup& Into) const;

	/** The player's body passes through what its own actor has, so the solids have another one. */
	UPROPERTY()
	TObjectPtr<AActor> Holder;
	/** Parts that look the same share theirs. Null for one that has none. */
	UPROPERTY()
	TMap<FString, TObjectPtr<UBodySetup>> Bodies;
	TSharedPtr<FJsonObject> List;
	TSet<FString> OpenDoors;
};
