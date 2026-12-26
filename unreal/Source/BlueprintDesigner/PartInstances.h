#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "GameModels.h"
#include "InstanceDataTypes.h"
#include "PartInstances.generated.h"

class UInstancedStaticMeshComponent;
class ULocalLightComponent;

/** Draws all parts with the same mesh and materials in one go, however many there are. */
UCLASS()
class UPartInstances : public UActorComponent
{
	GENERATED_BODY()

public:
	/** Id must not be shown yet. */
	void Add(const FString& Id, const FTransform& At, const TArray<FPartDraw>& Draws, const FPartPaint& Paint);
	void Remove(const FString& Id);
	/** These do nothing for a part that isn't drawn here. */
	void SetHidden(const FString& Id, bool bHidden);
	void SetBuilding(const FString& Id, bool bBuilding);
	/** Draws the part all in this material, or with it thinly over its own. Null for just its own. */
	void SetOver(const FString& Id, UMaterialInterface* Over, bool bReplaces = true);

	/** The first of the numbers that the player set, such as how far a door is open. */
	void SetState(const FString& Id, float State);

	/** Moves one of the part's draws, by its number, to a place in the part's own space. Once more to the same place when it stops, or it looks blurred. */
	void Move(const FString& Id, int32 Draw, const FTransform& To);

	/** Gives one of the part's draws other materials, by its number. */
	void Wear(const FString& Id, int32 Draw, const TArray<UMaterialInterface*>& Materials);

	/** Set this before the first part if the materials cut away more or less of it by themselves, so that shadows follow. */
	bool bCuts = false;

	struct FPart
	{
		FTransform At;
		TArray<FPartDraw> Draws;
		FPartPaint Paint;
		UMaterialInterface* Over = nullptr;
		bool bReplaces = false;
		bool bHidden = false;
		bool bBuilding = false;
		TArray<TPair<UInstancedStaticMeshComponent*, FPrimitiveInstanceId>> Instances;
		TArray<ULocalLightComponent*> Lights;
	};
	/** Null for a part that isn't drawn here. */
	const FPart* Find(const FString& Id) const { return Parts.Find(Id); }

private:
	void Hide(FPart& Part, bool FPart::* Why, bool bHidden);
	void Draw(FPart& Part);
	static void Erase(FPart& Part);
	UInstancedStaticMeshComponent* BatchFor(const FPartDraw& Draw, UMaterialInterface* Over);

	/** By mesh, what it wears, what lies over that and whether it dims the sky. */
	TMap<TTuple<UStaticMesh*, TArray<UMaterialInterface*>, UMaterialInterface*, bool>, TObjectPtr<UInstancedStaticMeshComponent>> Batches;
	TMap<FString, FPart> Parts;
};
