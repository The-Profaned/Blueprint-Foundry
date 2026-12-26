#pragma once

#include "Components/ActorComponent.h"
#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "JumpPads.generated.h"

class UPostProcessComponent;

/** Jump pads throw the player, and landing pads catch them. */
UCLASS()
class UJumpPads : public UActorComponent
{
	GENERATED_BODY()

public:
	UJumpPads();
	virtual void BeginPlay() override;
	virtual void TickComponent(float Seconds, ELevelTick Type, FActorComponentTickFunction* Function) override;

	/** Takes over a part as the helper lists it, if it is one of these. */
	void Add(const FJsonObject& Part, const FTransform& At);
	void Remove(const FString& Id) { Throws.Remove(Id); Catches.Remove(Id); }

private:
	/** Where each jump pad launches from, with Z the way it goes. */
	TMap<FString, FTransform> Throws;
	TMap<FString, FTransform> Catches;
	/** When the player was last thrown. */
	double Thrown = -1;
	bool bWasInJelly = false;
	/** What the player sees inside a landing pad. */
	UPROPERTY()
	TObjectPtr<UPostProcessComponent> Green;
};
