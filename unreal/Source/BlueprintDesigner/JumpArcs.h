#pragma once

#include "Components/InstancedStaticMeshComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "JumpArcs.generated.h"

/** Shows where jump pads throw the player: arrows along the way, and one over the place where they land. */
UCLASS()
class UJumpArcs : public UInstancedStaticMeshComponent
{
	GENERATED_BODY()

public:
	/** mLaunchVelocity of the game's jump pad, in cm/s. */
	static constexpr double LaunchSpeed = 2500;
	/** Where a part as the helper lists it launches from, with Z the way it goes. Unset for all but adjustable jump pads. */
	static TOptional<FTransform> LaunchOf(const FJsonObject& Part, const FTransform& At);
	/** Whether the ways of the pads around show while this part is in hand. */
	static bool Shows(const FString& Type);
	/** Follows the way from a launch, and tells each step. False if nothing was hit. Seconds is how long it took. */
	static bool Fly(const UWorld& World, const FTransform& Launch, FHitResult& Hit, double& Seconds, TFunctionRef<void(const FVector&)> Step = [](const FVector&) {});
	/** Null for Arrow without the game's model, and then only Landing is set. */
	void Show(const TArray<FTransform>& Launches, UStaticMesh* Arrow, UMaterialInterface* Paint);
	/** Where the first one lands, for the checks. */
	TOptional<FVector> Landing;
};
