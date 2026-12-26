#include "BuildHands.h"
#include "DesignerPawn.h"

#include "Components/SceneCaptureComponent2D.h"
#include "Components/SplineMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformMisc.h"
#include "Misc/FileHelper.h"
#include "PartView.h"
#include "PlayerMovement.h"
#include "PlaySettings.h"
#include "UnrealClient.h"

DEFINE_LOG_CATEGORY_STATIC(LogDesignerCheck, Log, All);

namespace
{
/** Somewhere else to look every second: over the floor further off, then close by. The sides of parts are too steep to build on. */
FRotator Around(float Time) { return FRotator(Time < 11 ? -25 : -65, FMath::FloorToInt(Time) % 11 * 12 - 60, 0); }

/** Takes a small picture of one bent piece of each model, with nothing else in it, and tells if every piece is on it. */
bool SeesBentPieces(AActor* Owner)
{
	constexpr int32 Side = 64;
	constexpr float Far = 60000;
	UTextureRenderTarget2D* Target = NewObject<UTextureRenderTarget2D>(Owner);
	Target->InitCustomFormat(Side, Side, PF_FloatRGBA, true);
	USceneCaptureComponent2D* Camera = NewObject<USceneCaptureComponent2D>(Owner);
	Camera->TextureTarget = Target;
	Camera->CaptureSource = SCS_SceneDepth;
	Camera->PrimitiveRenderMode = ESceneCapturePrimitiveRenderMode::PRM_UseShowOnlyList;
	Camera->bCaptureEveryFrame = Camera->bCaptureOnMovement = false;
	Camera->FOVAngle = 60;
	Camera->RegisterComponent();

	TSet<const UStaticMesh*> Seen;
	bool bAll = true;
	TInlineComponentArray<USplineMeshComponent*> Pieces(Owner);
	for (USplineMeshComponent* Piece : Pieces)
	{
		bool bKnown;
		Seen.Add(Piece->GetStaticMesh(), &bKnown);
		if (bKnown) continue;
		Camera->ShowOnlyComponents = {Piece};
		const FVector Away = FVector(1, 1, 1).GetSafeNormal() * Piece->Bounds.SphereRadius * 2.2;
		Camera->SetWorldLocationAndRotation(Piece->Bounds.Origin + Away, (-Away).Rotation());
		Camera->CaptureScene();
		TArray<FLinearColor> Depths;
		Target->GameThread_GetRenderTargetResource()->ReadLinearColorPixels(Depths, FReadSurfaceDataFlags(RCM_MinMax));
		int32 Count = 0;
		for (const FLinearColor& Depth : Depths) Count += Depth.R > 0 && Depth.R < Far;
		if (Count > 0) continue;
		bAll = false;
		UE_LOG(LogDesignerCheck, Error, TEXT("The bent piece at %s doesn't show"), *Piece->Bounds.Origin.ToCompactString());
	}
	Camera->DestroyComponent();
	UE_LOG(LogDesignerCheck, Display, TEXT("%d bent pieces of %d models"), Pieces.Num(), Seen.Num());
	return bAll;
}
}

/**
 * Plays through moving and building with real key presses, for -Check=<folder>, with pictures in the
 * folder. What it builds it also takes away, so the saved copy must be the same as the original. Ends
 * the program with 0 if every step worked.
 */
void ADesignerPawn::RunCheck(float DeltaSeconds)
{
	const TCHAR* Foundation = TEXT("/Game/FactoryGame/Buildable/Building/Foundation/Build_Foundation_8x1_01.Build_Foundation_8x1_01_C");
	APlayerController* Player = GetController<APlayerController>();
	const auto Key = [Player](const FKey& Which, EInputEvent Event) { Player->InputKey(FInputKeyEventArgs::CreateSimulated(Which, Event, Event == IE_Released ? 0 : 1)); };
	const auto Tap = [&Key](const FKey& Which) { Key(Which, IE_Pressed); Key(Which, IE_Released); };
	const auto Picture = [this](const TCHAR* Name) { FScreenshotRequest::RequestScreenshot(CheckFolder / Name + TEXT(".png"), true, false); };
	const auto Next = [this](const TCHAR* Done) { UE_LOG(LogDesignerCheck, Display, TEXT("%s"), Done); ++CheckStep; CheckTime = 0; };
	const auto End = [this](bool bWorked)
	{
		UE_LOG(LogDesignerCheck, Display, TEXT("Check %s"), bWorked ? TEXT("passed") : TEXT("failed"));
		// The packaged program has no log, and Unreal ends with 0 whatever is asked for.
		FFileHelper::SaveStringToFile(bWorked ? FString(TEXT("passed")) : FString::Printf(TEXT("failed at step %d: %s"), CheckStep, *Message), *(CheckFolder / TEXT("result.txt")));
		FPlatformMisc::RequestExitWithStatus(false, bWorked ? 0 : 1);
		CheckFolder.Empty();
	};
	const FHandsState& Now = Hands->Get();
	const bool bReady = Now.Mode == EHands::Build && Now.Holograms > 0 && Now.Hologram != EHologram::Blocked;

	CheckTime += DeltaSeconds;
	if (CheckTime > 30)
	{
		if (!FScreenshotRequest::IsScreenshotRequested()) Picture(TEXT("stuck"));
		if (CheckTime < 31) return;
		UE_LOG(LogDesignerCheck, Error, TEXT("Stuck at step %d, %d parts, %s: %s. %s"), CheckStep, Parts->Num(), *Title(), *FString::Join(Hands->Get().Issues, TEXT(" ")), *Message);
		UE_LOG(LogDesignerCheck, Error, TEXT("At %s, looking %s"), *GetActorLocation().ToString(), *GetControlRotation().ToString());
		return End(false);
	}
	// Every step but the first waits a little, so that what it looks at is no longer from the step before.
	if (CheckStep > 0 && CheckTime < 0.5f) return;
	switch (CheckStep)
	{
	case 0:
		// Materials are compiled the first time they are seen.
		if (Parts->Num() == 0 || CheckTime < 15 || !Movement->IsMovingOnGround()) return;
		CheckParts = Parts->Num();
		CheckFrame = GFrameCounter;
		CheckFrom = GetActorLocation();
		Picture(TEXT("1-standing"));
		Key(EKeys::S, IE_Pressed);
		return Next(TEXT("Opened, standing on the ground"));
	case 1:
		// Off the edge of the floor and on over the ground outside.
		if (CheckTime < 1.5f || !Movement->IsMovingOnGround()) return;
		Key(EKeys::S, IE_Released);
		UE_LOG(LogDesignerCheck, Display, TEXT("%d parts, %.0f frames a second"), Parts->Num(), (GFrameCounter - CheckFrame) / CheckTime);
		UE_LOG(LogDesignerCheck, Display, TEXT("Walks at %.0f cm/s, %.0f cm from the start, eyes %.0f cm up"), Movement->Velocity.Size2D(), FVector::Dist2D(CheckFrom, GetActorLocation()), Eyes);
		if (!FMath::IsNearlyEqual(Movement->Velocity.Size2D(), 500, 1) || FVector::Dist2D(CheckFrom, GetActorLocation()) < 300) return End(false);
		if (!SeesBentPieces(this)) return End(false);
		Tap(EKeys::SpaceBar);
		CheckTime = 0.5f;
		++CheckStep;
		return;
	case 2:
		// The second press of the double press, a frame or more after the first.
		Tap(EKeys::SpaceBar);
		return Next(TEXT("Pressed jump twice"));
	case 3:
		if (!Movement->IsFlying()) return;
		SetActorLocation(FVector(CheckFrom.X, 0, 700));
		Hands->TakePart(Foundation);
		return Next(TEXT("Flying"));
	case 4:
		// Turns until there is room for a part on the floor.
		GetController()->SetControlRotation(Around(CheckTime));
		if (FMath::Frac(CheckTime) < 0.7f || !bReady) return;
		Picture(TEXT("2-hologram"));
		Tap(EKeys::H);
		return Next(TEXT("Aimed"));
	case 5:
		if (!Now.bLocked) return;
		Tap(EKeys::PageUp);
		return Next(TEXT("Locked"));
	case 6:
		Picture(TEXT("3-nudged"));
		Tap(EKeys::H);
		return Next(TEXT("Nudged"));
	case 7:
		if (Now.bLocked || !bReady) return;
		Tap(EKeys::LeftMouseButton);
		return Next(TEXT("Unlocked"));
	case 8:
		if (Parts->Num() != CheckParts + 1) return;
		// The new part is what the pointer is on now.
		Tap(EKeys::MiddleMouseButton);
		Tap(EKeys::R);
		return Next(TEXT("Placed"));
	case 9:
		if (Now.InHand.Id != Foundation || Now.BuildMode != 1) return;
		// Turned out of the way of the first, for a row.
		GetController()->SetControlRotation(Around(CheckTime));
		if (FMath::Frac(CheckTime) < 0.7f || !bReady) return;
		Tap(EKeys::LeftMouseButton);
		return Next(TEXT("Took a copy with the middle button, and changed the mode"));
	case 10:
		if (!Now.bStarted) return;
		// Looks over the floor, a quarter of a second at each place, until there is room for more than one.
		GetController()->SetControlRotation(FRotator(-20 - FMath::FloorToInt(FMath::Fmod(CheckTime, 5.f) * 4) * 1.25f, FMath::FloorToInt(CheckTime / 5) * 15 - 60, 0));
		if (FMath::Frac(CheckTime * 4) < 0.6f || Now.Holograms < 2 || !bReady) return;
		Picture(TEXT("4-row"));
		CheckRow = Now.Holograms;
		Tap(EKeys::LeftMouseButton);
		return Next(TEXT("Drew a row"));
	case 11:
		if (Parts->Num() != CheckParts + 1 + CheckRow) return;
		Key(EKeys::LeftControl, IE_Pressed);
		Tap(Shortcuts::Undo);
		return Next(TEXT("Placed the row"));
	case 12:
		if (Parts->Num() != CheckParts + 1) return;
		Key(EKeys::LeftControl, IE_Released);
		Tap(EKeys::F);
		return Next(TEXT("Took the row back with one undo"));
	case 13:
		if (Now.Mode != EHands::Dismantle) return;
		Key(EKeys::LeftControl, IE_Pressed);
		Tap(Shortcuts::Undo);
		return Next(TEXT("Dismantling"));
	case 14:
		if (Parts->Num() != CheckParts) return;
		// Back again, to dismantle it by hand.
		Key(EKeys::LeftControl, IE_Released);
		Hands->TakePart(Foundation);
		return Next(TEXT("Undid the first part"));
	case 15:
		if (Now.InHand.Id != Foundation || Now.BuildMode != 1) return;
		Tap(EKeys::E);
		return Next(TEXT("Took a foundation"));
	case 16:
		if (Now.InHand.Id == Foundation) return;
		Key(EKeys::E, IE_Pressed);
		return Next(TEXT("Switched to a similar part"));
	case 17:
		if (!Now.bSwitching || Now.Similar.IsEmpty()) return;
		// Pointing at one of them is in the check of the screens.
		Key(EKeys::E, IE_Released);
		return Next(TEXT("Held E for all similar parts"));
	case 18:
		if (Now.bSwitching) return;
		if (Now.InHand.Id != Foundation) return Hands->TakePart(Foundation);
		Key(EKeys::R, IE_Pressed);
		return Next(TEXT("Has the foundation again"));
	case 19:
		if (!Now.bChoosingMode) return;
		// One notch of the wheel, up.
		Key(EKeys::MouseWheelAxis, IE_Pressed);
		return Next(TEXT("Held R for the build modes"));
	case 20:
		if (Now.BuildMode != 0) return;
		Key(EKeys::R, IE_Released);
		return Next(TEXT("Chose the mode above with the wheel"));
	case 21:
		// The first part of the design, for the one in hand to line up with.
		if (Now.BuildMode != 0 || Now.bChoosingMode) return;
		Hands->TakePart(TEXT("/Game/FactoryGame/Buildable/Factory/StorageContainerMk1/Build_StorageContainerMk1.Build_StorageContainerMk1_C"));
		Key(EKeys::LeftControl, IE_Pressed);
		return Next(TEXT("Let go of R"));
	case 22:
		GetController()->SetControlRotation(FRotator(-25 - FMath::Fmod(CheckTime, 1.f) * 20, FMath::FloorToInt(CheckTime) * 6 - 60, 0));
		// Some designs have only parts without connections, and nothing lines up with those.
		if (CheckTime > 25)
		{
			UE_LOG(LogDesignerCheck, Display, TEXT("Found nothing to line up with"));
		}
		else if (Now.Guides == 0 || Now.Holograms != 1) return;
		else Picture(TEXT("5-guidelines"));
		Key(EKeys::LeftControl, IE_Released);
		Hands->TakePart(Foundation);
		return Next(TEXT("Held Ctrl to line up with another part"));
	case 23:
		GetController()->SetControlRotation(Around(CheckTime));
		if (FMath::Frac(CheckTime) < 0.7f || !bReady) return;
		Tap(EKeys::LeftMouseButton);
		return Next(TEXT("Aimed again"));
	case 24:
		// Some build modes take a second click.
		if (Now.bStarted)
		{
			Tap(EKeys::LeftMouseButton);
			CheckTime = 0;
			return;
		}
		if (Parts->Num() != CheckParts + 1) return;
		Tap(EKeys::F);
		return Next(TEXT("Placed again"));
	case 25:
		if (Now.Mode != EHands::Dismantle) return;
		Picture(TEXT("5-dismantling"));
		Key(EKeys::LeftMouseButton, IE_Pressed);
		return Next(TEXT("Holding click"));
	case 26:
		if (Parts->Num() != CheckParts) return;
		Key(EKeys::LeftMouseButton, IE_Released);
		return Next(TEXT("Dismantled"));
	case 27:
		if (!Tools->PlayThrough(DeltaSeconds, Key, Picture))
		{
			// It has many steps of its own, and each may take as long as one of these. The half second is past the wait above.
			CheckTime = 0.5f + Tools->SinceLastStep();
			return;
		}
		// The tools have saved once too.
		Message.Empty();
		Key(EKeys::LeftControl, IE_Pressed);
		Tap(Shortcuts::Save);
		return Next(TEXT("Changed many parts at once, and undid it"));
	case 28:
		if (!Message.StartsWith(TEXT("Saved"))) return;
		Key(EKeys::LeftControl, IE_Released);
		Picture(TEXT("19-saved"));
		return Next(TEXT("Saved"));
	default:
		if (CheckTime < 2) return;
		End(true);
	}
}
