#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "GameModels.h"
#include "ThrownItems.generated.h"

class UMaterialInterface;
class UPartInstances;
class UStaticMesh;
class UStaticMeshComponent;

/** What a part costs of one item. */
struct FItemCost
{
	/** Its class path. */
	FString Item;
	int32 Amount = 0;
};

/** The items that fly from the player to what is being built, and the sparks around that. */
UCLASS()
class UThrownItems : public UActorComponent
{
	GENERATED_BODY()

public:
	UThrownItems();
	void Open(UGameModels& InLooks);
	virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function) override;

	/** Which item each of so many throws shows, one kind after another as they are listed. */
	static TArray<FString> Queue(TConstArrayView<FItemCost> Cost, int32 Throws);
	/** False without a model of the item. It leaves the player at Leaves and is there at Lands, both in game time, unless what For tells is over by then. */
	bool Throw(const FString& Item, const FVector& Onto, double Leaves, double Lands, TFunction<bool()> For);
	/** Ends all of it at once. */
	void Clear();
	/** For a part that is done. */
	void Burst(const FBox& Around);
	/** For a piece of a belt or pipe that starts to grow at Start and takes so many seconds. */
	void Trail(const FVector& From, const FVector& Way, double Start, double Takes);

private:
	struct FThrow
	{
		TArray<FPartDraw> Draws;
		TArray<TWeakObjectPtr<UStaticMeshComponent>> Shown;
		FVector From, Onto, Axis;
		double Leaves = 0, Lands = 0, Height = 0;
		TFunction<bool()> For;
	};
	/** Kind and Third are what Materials/spark.hlsl calls Times.y and Times.z. */
	void Spark(const FVector& At, const FVector& Size, double Start, int32 Kind, double Third);

	UPROPERTY()
	TObjectPtr<UGameModels> Looks;
	UPROPERTY()
	TObjectPtr<UPartInstances> Sparks;
	/** The sparks of one group, and of one for a part that is done. */
	UPROPERTY()
	TObjectPtr<UStaticMesh> Few;
	UPROPERTY()
	TObjectPtr<UStaticMesh> Many;
	UPROPERTY()
	TObjectPtr<UMaterialInterface> Glow;
	TArray<FThrow> Throws;
	/** When each group of sparks is over, by its name in Sparks. */
	TMap<FString, double> Ends;
	int32 Names = 0;
};
