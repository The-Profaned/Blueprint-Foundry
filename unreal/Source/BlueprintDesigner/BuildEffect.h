#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "GameModels.h"
#include "ThrownItems.h"
#include "BuildEffect.generated.h"

class UMaterialInterface;
class UPartInstances;
class UPartView;
class UProceduralMeshComponent;
class UStaticMeshComponent;
struct FPartLook;

/**
 * Parts rise in glowing orange when they are built, and are gone in shreds when they are dismantled, with the game's own times.
 * A copy of the part plays it, moved by its material alone, while the real one waits out of sight.
 */
UCLASS()
class UBuildEffect : public UActorComponent
{
	GENERATED_BODY()

public:
	UBuildEffect();
	void Watch(UPartView& InView, UGameModels& Looks);
	/** Ends the items and sparks on their way. The parts themselves end when they are gone. */
	void Stop();
	virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* Function) override;

	/** How many times items are thrown at parts that cost this many together, ten times a second. */
	static int32 ThrowsFor(int32 Items);
	/** The number by which the game chooses the sound at the end, for a building of so many cubic meters. */
	static int32 ThumpFor(double Volume);

private:
	struct FCopy
	{
		/** The part, and what it was when this began. Empty for one that is dismantled. */
		FString Id;
		TWeakObjectPtr<UProceduralMeshComponent> Shape;
		FTransform At;
		TArray<FPartDraw> Draws;
		TArray<TWeakObjectPtr<UStaticMeshComponent>> Pieces;
		FBox Box{ForceInit};
		/** In Copies. */
		FString Name;
		/** When all that was built with it began, and until when a belt or pipe among it grows. */
		double Start = 0, Grown = 0, End = 0;
		/** Around all that was built in one go, for the first of it. */
		FBox Whole{ForceInit};
	};
	struct FSound
	{
		/** The Start of the parts it is for, as it isn't heard once they are gone. */
		double Start = 0, At = 0;
		const TCHAR* Event = nullptr;
		double Number = -1;
		bool operator==(const FSound&) const = default;
	};
	FCopy CopyOf(const FPartLook& Look, UMaterialInterface* Paint);
	/** For parts that come and go in the older way, from the ground up. Takes is below zero for one that comes. */
	void Dissolve(FCopy& Copy, double Takes);
	/** Shows all that was built in one go. */
	void Rise();
	void Show(FCopy& Copy, const FPartPaint& Numbers);
	void Drop(FCopy& Copy);
	/** Starts and ends the sounds that are due. */
	void PlaySounds();

	UPROPERTY()
	TObjectPtr<UPartView> View;
	UPROPERTY()
	TObjectPtr<UPartInstances> Copies;
	UPROPERTY()
	TObjectPtr<UThrownItems> Thrown;
	UPROPERTY()
	TObjectPtr<UMaterialInterface> Building;
	UPROPERTY()
	TObjectPtr<UMaterialInterface> Dismantling;
	TArray<FCopy> Built, Playing;
	TArray<FSound> Sounds;
	/** Whether the sound of a growing belt or pipe is on. */
	bool bGrows = false;
	TArray<FItemCost> Cost;
	int32 Names = 0;
};
