#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "SignPictures.generated.h"

class SWidget;
class UGameModels;
class UMaterialInstanceDynamic;
class UMaterialInterface;
class UTexture2D;
struct FCompositeFont;
struct FPartDraw;

/**
 * Draws what signs show, with the layouts, icons and font from the person's own game. The rules for colors,
 * backgrounds and widths are the game's own, as its layouts carry them out. Signs that look the same share one picture.
 */
UCLASS()
class USignPictures : public UObject
{
	GENERATED_BODY()

public:
	/** Reads signs.json next to the models' own list. Without it signs stay blank. */
	void Open(UGameModels* InModels);
	/** Puts the sign's picture on its front. Sign is what helper/signs.ts sends, and may be empty for a new sign. */
	void Dress(TArray<FPartDraw>& Draws, const FString& Type, const FJsonObject& Sign);
	/** Adds the names the game writes on a part as the helper lists it, the buttons of an elevator, and what a conveyor monitor shows. */
	void Label(TArray<FPartDraw>& Draws, const FString& Type, const FJsonObject& Part);
	/** What a button of an elevator wears, as the helper lists it, in this light. */
	TArray<UMaterialInterface*> ButtonFaces(const FJsonObject& Button, const FLinearColor& Light);
	/** The same as a widget for the screens, as large as fits. Null without signs.json. */
	TSharedPtr<SWidget> Preview(const FString& Type, const FJsonObject& Sign, const FVector2D& Within);

private:
	/** Everything needed to draw one sign, with the defaults filled in. */
	struct FLook
	{
		TSharedPtr<FJsonObject> Layout;
		/** Of the sign, which can be wider than what the layout was made for. */
		FVector2D Size = FVector2D::ZeroVector;
		TMap<FString, FString> Texts;
		TMap<FString, int32> Icons;
		FLinearColor Foreground, Background, Auxiliary;
	};
	/** False when the sign or its layout isn't known. */
	bool Read(const FString& Type, const FJsonObject& Sign, FLook& Look) const;
	UMaterialInstanceDynamic* Draw(const FLook& Look, const FIntPoint& Pixels);
	/** A picture of a widget on the front of a sign. */
	UMaterialInstanceDynamic* Print(const TSharedRef<SWidget>& Shown, const FIntPoint& Pixels, float Scale, const FLinearColor& Under);
	/** Where the picture for this key is kept. Null until it is drawn. */
	TObjectPtr<UMaterialInstanceDynamic>& FaceFor(const FString& Key);
	/** Whether all of it is in one color, as on signs that serve as lamps. */
	bool IsPlain(const FLook& Look) const;
	TSharedRef<SWidget> Widget(const FJsonObject& Of, const FLook& Look);
	TSharedRef<SWidget> Image(const FJsonObject& Of, const FLook& Look);
	TSharedRef<SWidget> Text(const FJsonObject& Of, const FLook& Look) const;
	/** One of the backgrounds that the game draws by a formula. */
	UTexture2D* Formula(int32 Kind, float Shift);
	TSharedPtr<FJsonObject> Icon(int32 Id) const;

	UPROPERTY()
	TObjectPtr<UGameModels> Models;
	/** By a hash of everything a sign shows, since Unreal takes keys for the same that differ only in capital letters. */
	UPROPERTY()
	TMap<FString, TObjectPtr<UMaterialInstanceDynamic>> Faces;
	UPROPERTY()
	TMap<int32, TObjectPtr<UTexture2D>> Formulas;

	TSharedPtr<FJsonObject> List;
	TSharedPtr<const FCompositeFont> Font;
};
