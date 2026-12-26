#include "LooksCheck.h"

#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Components/LightComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/SkyLightComponent.h"
#include "Engine/DirectionalLight.h"
#include "Engine/ExponentialHeightFog.h"
#include "Engine/PostProcessVolume.h"
#include "Engine/SkyLight.h"
#include "Engine/StaticMesh.h"
#include "Engine/TextureCube.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/HUD.h"
#include "GameFramework/PlayerController.h"
#include "GameModels.h"
#include "HAL/PlatformMisc.h"
#include "HAL/PlatformTime.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Parse.h"
#include "Misc/Paths.h"
#include "PartInstances.h"
#include "RenderTimer.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "ShaderCompiler.h"
#include "SignPictures.h"
#include "UnrealClient.h"

DEFINE_LOG_CATEGORY_STATIC(LogDesignerLooks, Log, All);

namespace
{
/** Far from the room, so that nothing else is in the picture. */
const FVector Stage(0, 0, 50000);
constexpr double Settle = 0.25;
}

bool ULooksCheck::ShouldCreateSubsystem(UObject* Outer) const
{
	return FString(FCommandLine::Get()).Contains(TEXT("-Looks=")) && Super::ShouldCreateSubsystem(Outer);
}

TStatId ULooksCheck::GetStatId() const { RETURN_QUICK_DECLARE_CYCLE_STAT(ULooksCheck, STATGROUP_Tickables); }

/** The game's icons are lit from the front by white light, with little around them. Turn is where the camera went. */
static void LightLikeIcons(UWorld& World, double Turn)
{
	// The room's lens goes too, which is made for the sun.
	for (TActorIterator<AActor> Each(&World); Each; ++Each)
		if (Each->IsA<ALight>() || Each->IsA<ASkyLight>() || Each->IsA<AExponentialHeightFog>() || Each->IsA<ASkyAtmosphere>() || Each->IsA<APostProcessVolume>()) Each->Destroy();
	ADirectionalLight* Lamp = World.SpawnActor<ADirectionalLight>();
	Lamp->SetMobility(EComponentMobility::Movable);
	Lamp->SetActorRotation(FRotator(-40, -75 + Turn, 0));
	Lamp->GetLightComponent()->SetIntensity(2.5f);
	USkyLightComponent* Around = World.SpawnActor<ASkyLight>()->GetLightComponent();
	Around->SetMobility(EComponentMobility::Movable);
	Around->SourceType = SLS_SpecifiedCubemap;
	Around->SetCubemap(LoadObject<UTextureCube>(nullptr, TEXT("/Engine/EngineResources/GrayLightTextureCube.GrayLightTextureCube")));
	Around->SetIntensity(0.6f);
	Around->SetLightColor(FLinearColor(0.72f, 0.8f, 1));
}

void ULooksCheck::OnWorldBeginPlay(UWorld& World)
{
	Super::OnWorldBeginPlay(World);
	FString Models(TEXT("C:/SatisfactoryModels/unreal"));
	FParse::Value(FCommandLine::Get(), TEXT("Looks="), Folder);
	FParse::Value(FCommandLine::Get(), TEXT("LooksModels="), Models);
	FParse::Value(FCommandLine::Get(), TEXT("LooksSwatch="), Swatch);
	FParse::Value(FCommandLine::Get(), TEXT("LooksFinish="), Finish);
	FParse::Value(FCommandLine::Get(), TEXT("LooksCopies="), Copies);
	FParse::Value(FCommandLine::Get(), TEXT("LooksTurn="), Turn);
	FFileHelper::LoadFileToStringArray(Parts, *(Folder / TEXT("parts.txt")));
	Camera = World.SpawnActor<ACameraActor>();
	Camera->GetCameraComponent()->SetFieldOfView(30);
	Camera->GetCameraComponent()->SetConstraintAspectRatio(false);
	// The same exposure for all, so dark parts stay dark.
	FPostProcessSettings& Lens = Camera->GetCameraComponent()->PostProcessSettings;
	Lens.bOverride_AutoExposureMinBrightness = Lens.bOverride_AutoExposureMaxBrightness = true;
	Lens.AutoExposureMinBrightness = Lens.AutoExposureMaxBrightness = 1;
	Shown = NewObject<UPartInstances>(Camera);
	Shown->RegisterComponent();
	Game = NewObject<UGameModels>(this);
	if (!Game->Open(Models)) UE_LOG(LogDesignerLooks, Error, TEXT("No parts in %s"), *Models);
	Signs = NewObject<USignPictures>(this);
	Signs->Open(Game);
	FFileHelper::LoadFileToStringArray(SignLines, *(Folder / TEXT("signs.txt")));
}

void ULooksCheck::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	APlayerController* Player = GetWorld()->GetFirstPlayerController();
	if (!Player || bDone) return;
	Player->SetViewTarget(Camera);
	if (Player->GetHUD()) Player->GetHUD()->bShowHUD = false;
	Time += DeltaSeconds;
	if (Next > 0 && !bTaken && Time > Settle / 2)
	{
		Drawn += DeltaSeconds;
		++Frames;
	}
	if (Next == 0 || (Time > Settle && !(GShaderCompilingManager && GShaderCompilingManager->IsCompiling())))
	{
		if (Next > 0 && !bTaken)
		{
			if (Copies > 1 && Frames > 0) UE_LOG(LogDesignerLooks, Display, TEXT("%d copies: %.2f ms a frame over %d frames, %.2f ms on the graphics card"), Copies, Drawn / Frames * 1000, Frames, FPlatformTime::ToMilliseconds(RHIGetGPUFrameCycles()));
			FScreenshotRequest::RequestScreenshot(Folder / FString::Printf(TEXT("%d.png"), Next - 1), false, false);
			bTaken = true;
			Time = Settle - 0.05;
			return;
		}
		const double Start = FPlatformTime::Seconds();
		for (int32 I = 0; I < Copies; ++I) Shown->Remove(FString::FromInt(I));
		if (Copies > 1 && Next > 0) UE_LOG(LogDesignerLooks, Display, TEXT("Took %d copies away in %.0f ms"), Copies, (FPlatformTime::Seconds() - Start) * 1000);
		if (Next >= Parts.Num())
		{
			bDone = true;
			FPlatformMisc::RequestExitWithStatus(false, 0);
			return;
		}
		if (Next == 0) LightLikeIcons(*GetWorld(), Turn);
		Show(Parts[Next++]);
		Time = 0;
		bTaken = false;
		Drawn = 0;
		Frames = 0;
	}
}

void ULooksCheck::Show(const FString& Type)
{
	const double Start = FPlatformTime::Seconds();
	Game->Prepare({Type});
	TArray<FPartDraw> Draws = Game->DrawsOf(Type);
	// signs.txt holds what each sign shows, line by line, in the order of parts.txt.
	TSharedPtr<FJsonObject> Sign = MakeShared<FJsonObject>();
	if (SignLines.IsValidIndex(Next - 1)) FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(SignLines[Next - 1]), Sign);
	if (Sign) Signs->Dress(Draws, Type, *Sign);
	Signs->Label(Draws, Type, FJsonObject());
	FPartPaint Paint = Game->PaintOf(Type, Swatch, Finish);
	// The game's icons show the part at work.
	Paint[6] = 1;
	FBox Box(ForceInit);
	for (const FPartDraw& Draw : Draws) Box += Draw.Mesh->GetBounds().TransformBy(Draw.At).GetBox();
	if (!Box.IsValid) Box = FBox(FVector(-1), FVector(1));
	const int32 Side = FMath::CeilToInt(FMath::Sqrt(double(Copies)));
	// Many copies share the largest designer's 48 m, as a full blueprint would.
	const FVector Step = (Box.GetSize() + FVector(100)).ComponentMin(FVector(Copies > 100 ? 4800. / Side : MAX_dbl));
	if (Copies > 100) Box.Max += FVector((Side - 1) * Step.X, (Side - 1) * Step.Y, 0);
	for (int32 I = 0; I < Copies; ++I)
		Shown->Add(FString::FromInt(I), FTransform(Stage + FVector((I % Side) * Step.X, (I / Side) * Step.Y, 0)), Draws, Paint);
	UE_LOG(LogDesignerLooks, Display, TEXT("%s: %d meshes in %.0f ms"), *Type, Draws.Num(), (FPlatformTime::Seconds() - Start) * 1000);

	const FVector Middle = Stage + Box.GetCenter() + FVector(Copies > 100 ? 0 : Step.X * (Side - 1) / 2, 0, 0);
	// Flat parts face the other way than machines do.
	const FRotator Look = SignLines.IsEmpty() ? FRotator(-25, (Box.GetSize().X < Box.GetSize().Y / 4 ? -158 : -115) + Turn, 0) : FRotator(0, -90, 0);
	Camera->SetActorLocationAndRotation(Middle - Look.Vector() * Box.GetExtent().Size() / FMath::Tan(FMath::DegreesToRadians(SignLines.IsEmpty() ? 8 : 6)), Look);
}
