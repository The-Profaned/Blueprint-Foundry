#pragma once

#include "CoreMinimal.h"
#include "Components/SceneComponent.h"
#include "BuildGunView.generated.h"

class ADesignerPawn;
class UGameModels;
class UProceduralMeshComponent;

/**
 * The build gun and the arms that hold it, in front of the camera that this is attached to. They are the game's own, from the folder
 * `gun` among the exported models, and without that folder nothing shows. Its file has every moment of every move as the camera sees it,
 * so there are no bones here to work out.
 */
UCLASS()
class UBuildGunView : public USceneComponent
{
	GENERATED_BODY()

public:
	UBuildGunView();
	virtual void BeginPlay() override;
	virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* TickFunction) override;

	/** The move it is in, for the check. "none" without the exported gun, and "away" while it isn't out. */
	FString Doing() const { return Moves.IsEmpty() ? TEXT("none") : IsVisible() ? Now.ToString() : TEXT("away"); }

private:
	bool Read(const FString& Folder);
	UProceduralMeshComponent* AddMesh();
	/** Goes over to a move, in so many seconds. */
	void Go(FName Move, float Blend, float Speed = 1);
	/** What it does by itself: hold still, or swing as the player runs. */
	FName AtEase() const;
	void Pose(float DeltaTime);
	const ADesignerPawn& Pawn() const;

	/** Four bones for a corner of the mesh, and how much each pulls. */
	struct FPull
	{
		int32 Bone[4];
		float Weight[4];
	};
	struct FPiece
	{
		TArray<FVector3f> Places, Normals;
		TArray<FVector4f> Tangents;
		TArray<FVector2f> Coordinates;
		TArray<FPull> Pulls;
		/** The bone that moves the most of it. The mesh goes along with that one, so that the engine knows how it moves and doesn't smear it. */
		int32 Lead = 0;
	};
	TArray<FPiece> Pieces;
	/** Where a bone takes the mesh as it was modelled: the three axes and the origin, as the camera sees them. */
	struct FBone
	{
		FVector3f X, Y, Z, At;
	};
	struct FMove
	{
		float Rate = 30;
		TArray<FBone> Bones;
	};
	TMap<FName, FMove> Moves;
	int32 BoneCount = 0;

	FName Now;
	float Time = 0, Speed = 1, Blend = 0, BlendLeft = 0;
	/** The last pose, and the one that the move started from. */
	TArray<FBone> Posed, Before;

	UPROPERTY()
	TObjectPtr<UGameModels> Looks;
	/** One for each piece, and the light. */
	UPROPERTY()
	TArray<TObjectPtr<UProceduralMeshComponent>> Meshes;
};
