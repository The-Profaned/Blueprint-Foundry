#include "GlbMaterial.h"

#include "Engine/Texture2D.h"
#include "Glb.h"
#include "ImageUtils.h"
#include "Materials/MaterialInstanceDynamic.h"

namespace
{
UTexture2D* LoadTexture(const FGlb& Glb, const FGlbObject& Owner, const TCHAR* Field)
{
	const FGlbObject* Reference;
	int32 Index, Source, View;
	if (!Owner || !Owner->TryGetObjectField(Field, Reference) || !(*Reference)->TryGetNumberField(TEXT("index"), Index)) return nullptr;
	const FGlbObject Texture = Glb.Item(TEXT("textures"), Index);
	if (!Texture || !Texture->TryGetNumberField(TEXT("source"), Source)) return nullptr;
	const FGlbObject Image = Glb.Item(TEXT("images"), Source);
	if (!Image || !Image->TryGetNumberField(TEXT("bufferView"), View)) return nullptr;
	// shortcut: no smaller copies for distance, so far textures shimmer; bake proper assets when that shows.
	return FImageUtils::ImportBufferAsTexture2D(TArray<uint8>(Glb.View(View)));
}

/** How the picture goes on past its edges. Unreal's glTF materials work that out themselves. */
FLinearColor Tiling(const FGlb& Glb, const FGlbObject& Owner, const TCHAR* Field)
{
	int32 Index = -1, Sampler = -1;
	Owner->GetObjectField(Field)->TryGetNumberField(TEXT("index"), Index);
	Glb.Item(TEXT("textures"), Index)->TryGetNumberField(TEXT("sampler"), Sampler);
	const FGlbObject Edges = Glb.Item(TEXT("samplers"), Sampler);
	const auto Way = [&Edges](const TCHAR* Name)
	{
		int32 Value = 0;
		if (Edges) Edges->TryGetNumberField(Name, Value);
		return Value == 33071 ? 1 : Value == 33648 ? 2 : 0;
	};
	return FLinearColor(Way(TEXT("wrapS")), Way(TEXT("wrapT")), 0, 0);
}
}

/** Unreal's own glTF materials. shortcut: normal and glow maps are left out until the first look is judged. */
UMaterialInterface* MakeGlbMaterial(const FGlb& Glb, int32 Index, UObject* Outer)
{
	const FGlbObject Source = Glb.Item(TEXT("materials"), Index);
	FString Mode = TEXT("OPAQUE");
	if (Source) Source->TryGetStringField(TEXT("alphaMode"), Mode);
	const TCHAR* Name = Mode == TEXT("BLEND") ? TEXT("MI_Default_Blend_DS") : Mode == TEXT("MASK") ? TEXT("MI_Default_Mask_DS") : TEXT("MI_Default_Opaque");
	UMaterialInterface* Parent = LoadObject<UMaterialInterface>(nullptr, *FString::Printf(TEXT("/InterchangeAssets/gltf/MaterialInstances/%s.%s"), Name, Name));
	if (!Parent) return nullptr;
	UMaterialInstanceDynamic* Material = UMaterialInstanceDynamic::Create(Parent, Outer);
	const FGlbObject* Surface;
	if (!Source || !Source->TryGetObjectField(TEXT("pbrMetallicRoughness"), Surface)) return Material;

	double Value;
	Material->SetScalarParameterValue(TEXT("MetallicFactor"), (*Surface)->TryGetNumberField(TEXT("metallicFactor"), Value) ? Value : 1);
	Material->SetScalarParameterValue(TEXT("RoughnessFactor"), (*Surface)->TryGetNumberField(TEXT("roughnessFactor"), Value) ? Value : 1);
	const TArray<TSharedPtr<FJsonValue>>* Color;
	if ((*Surface)->TryGetArrayField(TEXT("baseColorFactor"), Color) && Color->Num() == 4)
		Material->SetVectorParameterValue(TEXT("BaseColorFactor"),
			FLinearColor((*Color)[0]->AsNumber(), (*Color)[1]->AsNumber(), (*Color)[2]->AsNumber(), (*Color)[3]->AsNumber()));
	if (UTexture2D* Texture = LoadTexture(Glb, *Surface, TEXT("baseColorTexture")))
	{
		Material->SetTextureParameterValue(TEXT("BaseColorTexture"), Texture);
		Material->SetVectorParameterValue(TEXT("BaseColorTexture_TilingMethod"), Tiling(Glb, *Surface, TEXT("baseColorTexture")));
	}
	return Material;
}

UMaterialInstanceDynamic* MakePaint(const FLinearColor& Color, UObject* Outer)
{
	const TCHAR* Path = Color.A < 1 ? TEXT("/InterchangeAssets/gltf/MaterialInstances/MI_Default_Blend.MI_Default_Blend")
									: TEXT("/InterchangeAssets/gltf/MaterialInstances/MI_Default_Opaque.MI_Default_Opaque");
	UMaterialInstanceDynamic* Material = UMaterialInstanceDynamic::Create(LoadObject<UMaterialInterface>(nullptr, Path), Outer);
	Material->SetVectorParameterValue(TEXT("BaseColorFactor"), Color);
	Material->SetScalarParameterValue(TEXT("MetallicFactor"), 0);
	Material->SetScalarParameterValue(TEXT("RoughnessFactor"), 0.7f);
	return Material;
}
