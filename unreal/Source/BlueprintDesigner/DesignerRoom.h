#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "DesignerRoom.generated.h"

class UPartView;
class UProceduralMeshComponent;
class UStaticMeshComponent;

/** The designer's floor and edges, the ground around it, and the light. */
UCLASS()
class ADesignerRoom : public AActor
{
	GENERATED_BODY()

public:
	ADesignerRoom();
	virtual void BeginPlay() override;
	/** In cm. The middle of the floor is the world's origin. Shows the game's own designer of that size if there is a model of it. */
	void SetSize(const FVector& Size, UPartView& Models);
	/** Around the computer at the edge, in cm. Not valid without a model of the designer. */
	const FBox& GetComputer() const { return Computer; }

private:
	UPROPERTY()
	TArray<TObjectPtr<UProceduralMeshComponent>> Pieces;
	UPROPERTY()
	TObjectPtr<UStaticMeshComponent> Building;
	FBox Computer{ForceInit};
};
