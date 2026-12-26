#include "DesignerGameMode.h"

#include "DesignerPawn.h"
#include "Screens/DesignerScreens.h"
#include "Screens/ScreensCheck.h"

ADesignerGameMode::ADesignerGameMode()
{
	DefaultPawnClass = ADesignerPawn::StaticClass();
	HUDClass = ADesignerHUD::StaticClass();
}

ADesignerHUD::ADesignerHUD()
{
	PrimaryActorTick.bCanEverTick = true;
}

void ADesignerHUD::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Screens)
	{
		ADesignerPawn* Pawn = Cast<ADesignerPawn>(GetOwningPawn());
		if (!Pawn || !Pawn->HasActorBegunPlay()) return;
		Screens = MakeShared<FDesignerScreens>(*Pawn);
		Screens->Start();
	}
	Screens->Tick();
	RunScreensCheck(*Screens, DeltaSeconds);
}

void ADesignerHUD::EndPlay(const EEndPlayReason::Type Reason)
{
	Screens.Reset();
	Super::EndPlay(Reason);
}
