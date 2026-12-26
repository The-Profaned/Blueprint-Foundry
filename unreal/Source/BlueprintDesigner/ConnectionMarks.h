#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "ConnectionMarks.generated.h"

class UInstancedStaticMeshComponent;
class UMaterialInstanceDynamic;
class UStaticMesh;

/** Draws what the build gun shows at connections: arrows, plates and power bolts, and the rings of a pump's lift. */
UCLASS()
class UConnectionMarks : public UActorComponent
{
	GENERATED_BODY()

public:
	UConnectionMarks();

	/** Shows the `marks` and `paths` in a reply, and nothing without them. */
	void Show(const FJsonObject& Reply, TFunctionRef<UStaticMesh*(const FString&)> ModelFrom);
	void Hide();
	/** How many meshes stand there now, but for the running rings. */
	int32 Num() const;

	/** Moves the small rings on. */
	virtual void TickComponent(float DeltaTime, ELevelTick Type, FActorComponentTickFunction* Function) override;

private:
	struct FPath
	{
		float From = 0;
		TArray<FVector> Line;
	};

	UInstancedStaticMeshComponent* Layer(const FString& Key, UStaticMesh* Mesh, const FString& Color);

	/** By mesh and color. */
	UPROPERTY()
	TMap<FString, TObjectPtr<UInstancedStaticMeshComponent>> Layers;
	UPROPERTY()
	TObjectPtr<UInstancedStaticMeshComponent> Runners;
	TArray<FPath> Paths;
	float Longest = 0;
	float Travelled = 0;
};
