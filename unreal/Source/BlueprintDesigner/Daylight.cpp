#include "Daylight.h"

#include "Components/DirectionalLightComponent.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/SkyLightComponent.h"
#include "Components/VolumetricCloudComponent.h"
#include "Engine/DirectionalLight.h"
#include "Engine/ExponentialHeightFog.h"
#include "Engine/PostProcessVolume.h"
#include "Engine/SkyLight.h"
#include "Engine/World.h"
#include "Materials/MaterialInterface.h"

void MakeDaylight(UWorld& World)
{
	ASkyAtmosphere* Air = World.SpawnActor<ASkyAtmosphere>();
	Air->GetComponent()->SetSkyLuminanceFactor(FLinearColor(1.126667f, 1.126667f, 1.3f));
	ADirectionalLight* Sun = World.SpawnActor<ADirectionalLight>();
	// Not while spawning, which adds the tilt that a new light has of its own.
	Sun->SetActorRotation(FRotator(-59.5, -18.6, 0));
	UDirectionalLightComponent* Light = Cast<UDirectionalLightComponent>(Sun->GetLightComponent());
	Light->SetMobility(EComponentMobility::Movable);
	Light->SetIntensity(8);
	Light->SetLightColor(FLinearColor(1, 0.9284f, 0.7135f));
	Light->ContactShadowLength = 0.1f;
	Light->ContactShadowNonCastingIntensity = 0.5f;
	Light->SetAtmosphereSunLight(true);
	USkyLightComponent* Around = World.SpawnActor<ASkyLight>()->GetLightComponent();
	Around->SetMobility(EComponentMobility::Movable);
	// The game's is this coarse as well, and black below the horizon, so bare metal is dark from above.
	Around->CubemapResolution = 64;
	Around->SetRealTimeCaptureEnabled(true);
	// It reaches less far under and between parts, which hold how far everything is from them.
	Around->OcclusionMaxDistance = 800;
	Around->SetOcclusionContrast(0.5f);
	Around->SetMinOcclusion(0.1f);
	Around->SetOcclusionTint(FColor(30, 52, 58));

	// Unreal's clouds, because the game's are its own art. The light that parts get is without them, as the numbers above were compared like that.
	UVolumetricCloudComponent* Clouds = World.SpawnActor<AVolumetricCloud>()->FindComponentByClass<UVolumetricCloudComponent>();
	Clouds->SetMaterial(LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/MI_Clouds.MI_Clouds")));
	Clouds->SetVisibleInRealTimeSkyCaptures(false);

	UExponentialHeightFogComponent* Haze = World.SpawnActor<AExponentialHeightFog>(FVector(0, 0, -1875.85), FRotator::ZeroRotator)->GetComponent();
	Haze->SetFogDensity(0.03f);
	Haze->SetFogHeightFalloff(0.25f);
	Haze->SetFogInscatteringColor(FLinearColor(0.2134f, 0.5826f, 0.5886f));
	Haze->SetDirectionalInscatteringColor(FLinearColor(1, 0.6767f, 0.3319f));
	Haze->SetStartDistance(6310.7f);
	Haze->SetSecondFogDensity(0.01f);
	Haze->SetSecondFogHeightFalloff(0.9593f);
	Haze->SetSecondFogHeightOffset(-14479.5f);

	APostProcessVolume* Lens = World.SpawnActor<APostProcessVolume>();
	Lens->bUnbound = true;
	FPostProcessSettings& Eye = Lens->Settings;
	Eye.bOverride_AutoExposureMethod = Eye.bOverride_AutoExposureBias = Eye.bOverride_AutoExposureLowPercent = Eye.bOverride_AutoExposureHighPercent = true;
	Eye.AutoExposureMethod = AEM_Histogram;
	Eye.AutoExposureBias = 1.5f;
	Eye.AutoExposureLowPercent = 75;
	Eye.AutoExposureHighPercent = 95;
	Eye.bOverride_AutoExposureMinBrightness = Eye.bOverride_AutoExposureMaxBrightness = Eye.bOverride_AutoExposureSpeedUp = true;
	Eye.AutoExposureMinBrightness = 0.5f;
	Eye.AutoExposureMaxBrightness = 4;
	Eye.AutoExposureSpeedUp = 1;
	Eye.bOverride_BloomThreshold = true;
	Eye.BloomThreshold = 1;
	Eye.bOverride_AmbientOcclusionIntensity = Eye.bOverride_AmbientOcclusionRadius = Eye.bOverride_AmbientOcclusionPower = Eye.bOverride_AmbientOcclusionQuality = true;
	Eye.AmbientOcclusionIntensity = 0.7f;
	Eye.AmbientOcclusionRadius = 50;
	Eye.AmbientOcclusionPower = 4.5f;
	Eye.AmbientOcclusionQuality = 40;
	Eye.bOverride_AmbientOcclusionFadeDistance = Eye.bOverride_AmbientOcclusionFadeRadius = true;
	Eye.AmbientOcclusionFadeDistance = 6000;
	Eye.AmbientOcclusionFadeRadius = 4000;
}
