#include "DesignerPawn.h"

#include "BuildGunView.h"
#include "BuildHands.h"
#include "Camera/CameraComponent.h"
#include "Components/SpotLightComponent.h"
#include "Components/CapsuleComponent.h"
#include "DesignerRoom.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "PartSolids.h"
#include "PartView.h"
#include "PlaySettings.h"
#include "PlayerMovement.h"

namespace
{
// The game's own numbers, from its player, version 1.2.6. In cm, seconds and degrees.
constexpr float Radius = 40, HalfHeight = 90, FlyToggleTime = 0.2f;
}

ADesignerPawn::ADesignerPawn(const FObjectInitializer& Init)
	: Super(Init.SetDefaultSubobjectClass<UPlayerMovement>(CharacterMovementComponentName))
{
	PrimaryActorTick.bCanEverTick = true;
	GetCapsuleComponent()->InitCapsuleSize(Radius, HalfHeight);
	Movement = CastChecked<UPlayerMovement>(GetCharacterMovement());
	CrouchedEyeHeight = 48;
	JumpMaxHoldTime = 0.2f;
	bUseControllerRotationYaw = true;
	Camera = CreateDefaultSubobject<UCameraComponent>(TEXT("Camera"));
	Camera->SetupAttachment(RootComponent);
	Camera->bUsePawnControlRotation = true;
	// The gun reaches some 70 cm ahead, and a wall can be as near as the capsule's 40.
	Camera->SetEnableFirstPersonScale(true);
	Camera->SetFirstPersonScale(0.55f);
	// The numbers are those of the game's, from its player, without the pattern in its beam.
	Flashlight = CreateDefaultSubobject<USpotLightComponent>(TEXT("Flashlight"));
	Flashlight->SetupAttachment(Camera);
	Flashlight->SetRelativeLocation(FVector(65, 0, 0));
	Flashlight->bUseInverseSquaredFalloff = false;
	Flashlight->LightFalloffExponent = 1;
	Flashlight->IntensityUnits = ELightUnits::Unitless;
	Flashlight->Intensity = 2.8f;
	Flashlight->AttenuationRadius = 8000;
	Flashlight->OuterConeAngle = 30;
	Flashlight->SetCastShadows(false);
	Flashlight->SetVisibility(false);
	Hands = CreateDefaultSubobject<UBuildHands>(TEXT("Hands"));
	Gun = CreateDefaultSubobject<UBuildGunView>(TEXT("Gun"));
	Gun->SetupAttachment(Camera);
	Parts = CreateDefaultSubobject<UPartView>(TEXT("Parts"));
	Tools = CreateDefaultSubobject<UDesignTools>(TEXT("Tools"));
}

void ADesignerPawn::BeginPlay()
{
	Super::BeginPlay();
	Room = GetWorld()->SpawnActor<ADesignerRoom>();
	Movement->DisableMovement();
	Tools->Start(*this);

	Helper = MakeUnique<FHelper>();
	if (!Helper->Start(Parts->ModelsFolder))
	{
		#if WITH_EDITOR
		Message = TEXT("The helper didn't start. Install Node 22, then run: npm run build:unreal-helper");
#else
		Message = TEXT("A part of the designer is missing, so it can't open blueprints. Its folder has to be complete: put the whole folder back, or make the designer again.");
#endif
		return;
	}
	if (Parts->ModelsFolder.IsEmpty()) Message = TEXT("The folder with the exported models wasn't found, so parts are plain shapes. Start the designer again to choose the folder.");
	FParse::Value(FCommandLine::Get(), TEXT("Check="), CheckFolder);
	FString Path;
	if (FParse::Value(FCommandLine::Get(), TEXT("Blueprint="), Path)) Open(Path);
	else Ask(TEXT("recover"));
}

void ADesignerPawn::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Helper) return;
	while (const TSharedPtr<FJsonObject> Reply = Helper->Next()) Take(*Reply);
	if (!Helper->IsRunning())
	{
		Helper.Reset();
		Parts->HideGhost();
		Message = TEXT("A part of the designer stopped. Close it and start it again: it brings back your unsaved changes.");
		return;
	}
	if (!GetController<APlayerController>()) return;
	Move();
	ReadKeys();
	if (HasBlueprint())
	{
		const bool bMenu = Hands->Get().Mode == EHands::Menu;
		// The wheel of similar ones has the mouse and the keys.
		const bool bWheel = Tools->IsHolding() && Hands->Get().bSwitching;
		if (!bMenu && (bWheel || Tools->Update(*GetController<APlayerController>()))) Hands->PutAway(Tools->Held(), DeltaSeconds);
		else Hands->Update(DeltaSeconds);
	}
	if (!CheckFolder.IsEmpty()) RunCheck(DeltaSeconds);
}

void ADesignerPawn::Take(const FJsonObject& Reply)
{
	Hear(Reply);
	OnReply.Broadcast(Reply);
}

void ADesignerPawn::Move()
{
	APlayerController* Player = GetController<APlayerController>();
	const FPlaySettings& Play = FPlaySettings::Get();
	const bool bMenu = Hands->Get().Mode == EHands::Menu;
	const auto Down = [&](const FKey& Key) { return !bMenu && Player->IsInputKeyDown(Key); };
	const auto Pressed = [&](const FKey& Key) { return !bMenu && Player->WasInputKeyJustPressed(Key); };
	const auto Axis = [&](const FKey& More, const FKey& Less) { return (Down(More) ? 1.f : 0.f) - (Down(Less) ? 1.f : 0.f); };
	UPartSolids::LetOut(*GetCapsuleComponent());
	// The body shrinks at once in a crouch, and the eyes follow. Their speed is a guess.
	const float Half = GetCapsuleComponent()->GetScaledCapsuleHalfHeight(), Wanted = Half + BaseEyeHeight;
	Eyes = Eyes > 0 ? FMath::FInterpTo(Eyes, Wanted, GetWorld()->GetDeltaSeconds(), 15) : Wanted;
	Camera->SetRelativeLocation(FVector(0, 0, Eyes - Half));
	Camera->SetFieldOfView(Play.FieldOfView);

	// The cursor belongs to a panel.
	if (!bMenu && !Player->bShowMouseCursor)
	{
		float Right, Up;
		Player->GetInputMouseDelta(Right, Up);
		AddControllerYawInput(Right * Play.MouseSpeed());
		AddControllerPitchInput((Play.bInvertLook ? Up : -Up) * Play.MouseSpeed());
	}

	const FRotator Heading(0, GetControlRotation().Yaw, 0);
	FVector Wish(Axis(EKeys::W, EKeys::S), Axis(EKeys::D, EKeys::A), 0);
	if (!bMenu && !Stick.IsZero()) Wish = FVector(Stick.Y, Stick.X, 0);
	AddMovementInput(Heading.RotateVector(Wish).GetClampedToMaxSize(1));
	if (Play.bHoldToSprint) Movement->bSprint = Down(EKeys::LeftShift);
	else if (Pressed(EKeys::LeftShift)) Movement->bSprint = !Movement->bSprint;
	// It can be turned on before the first step.
	else if (Play.bEndSprint && Wish.IsZero() && !GetLastMovementInputVector().IsZero()) Movement->bSprint = false;

	const bool bFly = Movement->IsFlying();
	bool bToggle = Pressed(Shortcuts::Fly);
	if (Pressed(EKeys::SpaceBar))
	{
		const double Now = GetWorld()->GetTimeSeconds();
		bToggle |= Now - LastJump <= FlyToggleTime;
		LastJump = Now;
		if (!bFly && !Movement->LeaveLadder() && !Movement->JumpFromSlide()) Jump();
	}
	// A tap within one frame still jumps.
	else if (!Down(EKeys::SpaceBar)) StopJumping();
	if (bToggle) Movement->SetFlying(!bFly);
	Movement->Climb = Movement->IsFlying() ? Down(EKeys::SpaceBar) - Down(EKeys::C) : 0;
	if ((Play.bHoldToCrouch ? Down(EKeys::C) : Pressed(EKeys::C) != bool(Movement->bWantsToCrouch)) && !Movement->IsFlying()) Crouch();
	else UnCrouch();
}

void ADesignerPawn::ReadKeys()
{
	const APlayerController* Player = GetController<APlayerController>();
	if (Hands->Get().Mode == EHands::Menu) return;
	const auto Pressed = [Player](const FKey& Key) { return Player->WasInputKeyJustPressed(Key); };
	if (Pressed(EKeys::B)) Flashlight->ToggleVisibility();
	if (!HasBlueprint()) return;
	// In the open area, the answer says why it isn't saved.
	if (Pressed(Shortcuts::Save) && (bOpenArea || !SavePath.IsEmpty()))
	{
		Save(SavePath, MayReplace == SavePath && GetWorld()->GetRealTimeSeconds() < MayReplaceUntil);
		AskedHere = SavePath;
	}
	if (Pressed(Shortcuts::Redo)) Ask(TEXT("redo"));
	else if (Pressed(Shortcuts::Undo)) Ask(TEXT("undo"));
}

void ADesignerPawn::Enter()
{
	Movement->Velocity = FVector::ZeroVector;
	Movement->SetFlying(false);
	GetController()->SetControlRotation(FRotator::ZeroRotator);
	// Just inside, or in front if there are parts in the way.
	const FVector Inside(bOpenArea ? -2500 : -RoomSize.X / 2 + 150, 0, HalfHeight + 5);
	if (!TeleportTo(Inside, FRotator::ZeroRotator)) SetActorLocation(Inside - FVector(500, 0, 0));
}

void ADesignerPawn::Ask(const TCHAR* What, TFunctionRef<void(FJsonObject&)> Fill)
{
	if (!Helper) return;
	const TSharedRef<FJsonObject> Request = MakeShared<FJsonObject>();
	Request->SetStringField(TEXT("do"), What);
	Fill(*Request);
	Helper->Ask(Request);
}

void ADesignerPawn::OpenBlueprints()
{
	Hands->OpenMenu(TEXT("blueprints"));
}

FString ADesignerPawn::Title() const
{
	if (Tools->IsSelecting()) return Tools->Title();
	const FHandsState& Now = Hands->Get();
	switch (Now.Mode)
	{
	case EHands::Build:
	{
		FString Text = Now.Name;
		if (Now.bLocked) Text += TEXT(" (locked)");
		if (Now.BuildModes.Num() > 1) Text += TEXT(", ") + Now.BuildModes[FMath::Clamp(Now.BuildMode, 0, Now.BuildModes.Num() - 1)];
		return Text;
	}
	case EHands::Dismantle:
		return Now.HoldProgress > 0 ? FString::Printf(TEXT("Dismantling %d%%"), FMath::RoundToInt(Now.HoldProgress * 100)) : FString::Printf(TEXT("Dismantle, %d marked"), Now.Marked.Num());
	case EHands::Customize:
		return TEXT("Applying ") + Now.Name;
	case EHands::Menu:
		return FString();
	default:
		return Movement->IsFlying() ? TEXT("Flying") : TEXT("Looking around");
	}
}

