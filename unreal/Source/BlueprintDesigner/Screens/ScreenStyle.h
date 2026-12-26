#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "Fonts/SlateFontInfo.h"
#include "Styling/SlateTypes.h"
#include "UObject/GCObject.h"

class STextBlock;
class UTexture2D;

/** The looks that every screen shares. They are the designer's own and copy nothing from the game. */
namespace Ui
{
	/** Behind everything, see-through on purpose. */
	extern const FLinearColor Shade;
	/** Panels, and what stands out on them. */
	extern const FLinearColor Panel, Raised, Line;
	extern const FLinearColor Text, Muted;
	/** What is chosen or can be done now. */
	extern const FLinearColor Accent;
	/** The hologram's yellow and red. Used only for problems. */
	extern const FLinearColor Warning, Blocked;

	enum ESize { Small = 9, Body = 11, Heading = 13, Title = 20 };

	FSlateFontInfo Font(int32 Size = Body, bool bBold = false);
	/** White with round corners. Tint it with one of the colours above. */
	const FSlateBrush* Box();
	/** Only the edge of Box, two units wide, in Accent or Line. It can't be tinted. */
	const FSlateBrush* Edge(bool bChosen = true);

	/** A plain button, one that stands out, and a flat one for tiles, tabs and list rows. */
	const FButtonStyle& Button();
	const FButtonStyle& MainButton();
	const FButtonStyle& FlatButton();
	const FEditableTextBoxStyle& Field();
	const FScrollBarStyle& ScrollBar();

	/** For the ToolTip of any widget. Unreal's own is white. */
	TSharedRef<IToolTip> Tip(const FText& Words);
	TSharedRef<STextBlock> Label(const TAttribute<FText>& Words, int32 Size = Body, const FLinearColor& Color = Ui::Text, bool bBold = false);
}

/** What a swatch looks like in a new world of the game. Blueprints don't hold these colours. */
struct FPaintColors
{
	FLinearColor Primary, Secondary;
};

/**
 * The pictures from the person's own game, read from the models folder. A picture is loaded the first
 * time it is asked for and shows up a moment later. Without the folder every picture stays empty.
 */
class FPictures : public FGCObject, public TSharedFromThis<FPictures>
{
public:
	/** `PartFiles` is parts.json. pictures.json lists the rest, if the folder has it. Colours are in the folder with the full looks. */
	void Learn(const FString& InFolder, const TSharedPtr<FJsonObject>& PartFiles, const FString& LooksFolder);

	/** A part's picture, by class path. `Size` is the most pixels it needs: 128 or 256. Never null. */
	const FSlateBrush* Part(const FString& Type, int32 Size = 128);
	/** Any other picture, by the game's path to the texture. Never null. */
	const FSlateBrush* Texture(const FString& Path, int32 Size = 128);
	/** Whether there is a file for it, for screens that show a name instead. */
	bool HasPart(const FString& Type) const { return PartPictures.Contains(Type); }
	bool HasTexture(const FString& Path) const { return Textures.Contains(Path); }
	/** By the swatch's class path. Null when its colours aren't known. */
	const FPaintColors* Paint(const FString& Swatch) const { return Paints.Find(Swatch); }

	virtual void AddReferencedObjects(FReferenceCollector& Collector) override;
	virtual FString GetReferencerName() const override { return TEXT("FPictures"); }

private:
	const FSlateBrush* Load(const FString& File, int32 Size);

	FString Folder;
	TMap<FString, FString> PartPictures, Textures;
	TMap<FString, FPaintColors> Paints;
	TMap<FString, TSharedRef<FSlateBrush>> Brushes;
	TArray<TObjectPtr<UTexture2D>> Loaded;
};
