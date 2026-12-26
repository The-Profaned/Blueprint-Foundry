#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "GameModels.generated.h"

class ULocalLightComponent;
class UMaterialInterface;
class UMeshComponent;
class UStaticMesh;
class UTexture;

/** One mesh of a part, where it sits in the part, and what it wears instead of its own materials. */
struct FPartDraw
{
	UStaticMesh* Mesh = nullptr;
	FTransform At;
	TArray<UMaterialInterface*> Materials;
	/** The front of a sign, which shows its picture. */
	bool bFace = false;
	/** Keeps some of the sky's light from what is near it. */
	bool bDims = true;
	/** The player sets its angle, about its own origin. */
	bool bTurns = false;
	/** The part's own lights, which its first piece carries. */
	TArray<TSharedPtr<FJsonValue>> Lamps;
};

/** What the masters in Content/Materials read per part, in the game's own order: primary and secondary color, power, pattern, material, metal, roughness. Then what the player set, as helper/look.ts tells it. */
constexpr int32 PartPaintCount = 15, PartStateAt = 12;
using FPartPaint = TStaticArray<float, PartPaintCount>;

/**
 * The meshes, textures and materials from the person's own game, at full quality. They are read from the folder
 * that docs/look-and-feel.md tells how to make, only when a part needs them, and kept.
 */
UCLASS()
class UGameModels : public UObject
{
	GENERATED_BODY()

public:
	/** False if the folder has no usable list of parts. */
	bool Open(const FString& InFolder);
	/** Reads all files these parts need at once, which is several times faster than one by one. */
	void Prepare(const TSet<FString>& Types);
	/** Empty for a part that isn't in the folder. Piece is one of the names in the list, such as mTopMesh, or the number of one of the sizes a part comes in. */
	TArray<FPartDraw> DrawsOf(const FString& Type, const FString& Piece = FString());
	/**
	 * The legs and feet a part stands on, where the game shows them. Ground is how far above the part the ground under a foot
	 * is, by the foot's number, so below is negative. A foot that isn't in it stands level.
	 */
	TArray<FPartDraw> LegsOf(const FString& Type, const TMap<int32, double>& Ground);
	/** Where the legs of a part hang, by the number of the foot, and how long they can get. Empty for a part without. */
	TMap<int32, FTransform> FeetOf(const FString& Type, double& Longest) const;
	/** Lights one of the lamps of a part that is here. */
	static ULocalLightComponent* Light(AActor* Owner, const FJsonObject& Lamp, const FTransform& Here);
	/** Swatch and Finish are class paths, and may be empty: a part without them has the look the game gives a new one. */
	FPartPaint PaintOf(const FString& Type, const FString& Swatch, const FString& Finish) const;
	/** Paints a mesh that isn't one of many instances, such as a piece of a belt. */
	static void SetPaint(UMeshComponent* Component, const FPartPaint& Numbers);
	/** Lets Texture find more pictures of the same folder. */
	void AddTextures(const FJsonObject& More);
	/** Null for one that isn't in the folder. */
	UTexture* Texture(const FString& Path);
	UStaticMesh* Mesh(const FString& Path);
	const FString& InFolder() const { return Folder; }
	UMaterialInterface* Material(const FString& Path);

private:
	const TArray64<uint8>& File(const FString& Name);

	UPROPERTY()
	TMap<FString, TObjectPtr<UStaticMesh>> Meshes;
	UPROPERTY()
	TMap<FString, TObjectPtr<UMaterialInterface>> Materials;
	UPROPERTY()
	TMap<FString, TObjectPtr<UTexture>> Textures;

	FString Folder;
	TSharedPtr<FJsonObject> List;
	/** Read, but not yet made into what they hold. */
	TMap<FString, TArray64<uint8>> Files;
};
