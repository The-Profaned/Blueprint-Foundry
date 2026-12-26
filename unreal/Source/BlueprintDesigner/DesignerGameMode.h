#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "GameFramework/HUD.h"
#include "DesignerGameMode.generated.h"

class FDesignerScreens;

UCLASS()
class ADesignerGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	ADesignerGameMode();
};

/** Keeps the screens for as long as the player has a pawn. */
UCLASS()
class ADesignerHUD : public AHUD
{
	GENERATED_BODY()

public:
	ADesignerHUD();
	virtual void Tick(float DeltaSeconds) override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
	TSharedPtr<FDesignerScreens> Screens;
};
