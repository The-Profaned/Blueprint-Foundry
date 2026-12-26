#pragma once

#include "CoreMinimal.h"
#include "ScreenStyle.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/SCompoundWidget.h"
#include "Widgets/Views/STableRow.h"

class FDesignerScreens;
enum class EScreen : uint8;
struct FScreenDesigner;
struct FScreenWorlds;

/** What the two blueprint screens share. */
namespace Pieces
{
	/** A blueprint as the lists show it. */
	struct FCard
	{
		TAttribute<FString> Name, Icon;
		TAttribute<FLinearColor> Color;
		TAttribute<FText> Date, Description;
	};
	/** The icon on the blueprint's colour, or the first letter of the name without one. */
	TSharedRef<SWidget> Picture(const TSharedRef<FPictures>& Pictures, const FCard& Card, float Size);
	TSharedRef<SWidget> Card(const TSharedRef<FPictures>& Pictures, const FCard& Card);

	TSharedRef<SButton> Button(const TAttribute<FText>& Words, const FButtonStyle& Style, FName Tag, TFunction<void()> Do);
	/** One of several, with an edge around the chosen one. */
	TSharedRef<SWidget> Choice(const TAttribute<FText>& Words, FName Tag, TFunction<bool()> IsChosen, TFunction<void()> Do);
	/** With at most this many digits after the point. `Set` gets the number that was typed. */
	TSharedRef<SWidget> NumberField(FName Tag, TFunction<double()> Get, TFunction<void(double)> Set, int32 Digits);
	/** A question in front of the screen that has to be answered first. */
	TSharedRef<SWidget> Question(const TAttribute<FText>& Words, const TArray<TSharedRef<SWidget>>& Answers);
	/** Asks before `Path` goes to the Recycle Bin, and empties it. There is no question while that is empty. The tags of the answers start with `Called`. */
	TSharedRef<SWidget> SureToDelete(FDesignerScreens& Screens, FString& Path, const FString& Called);
	/** Only the thumb, for in front of something else. */
	const FSliderStyle& Slider();
	/** Something in a panel. Solid over another panel, or its texts shine through. */
	/** A picture on a tile this wide, with a small name under it. Without a name it is only the picture. */
	TSharedRef<SWidget> Named(const TSharedRef<SWidget>& Picture, const TAttribute<FText>& Name, float Tile);
	TSharedRef<SWidget> Panel(const TSharedRef<SWidget>& Content, bool bSolid = false);
	/** Over the whole window. */
	const FSlateBrush* Fill();

	FText SizeText(const FScreenDesigner& Designer);
	/** Why a blueprint can't have this name, or empty when it can. `Was` is the one its file has already, and `Path` how long the path of its .sbp file is. */
	FString NameProblem(const FString& Name, const FString& Was, int32 Path);
	/** The folders to save in: one for each world, and `Folder`, which becomes the first of them if it is empty. */
	TArray<FString> Folders(const FScreenWorlds& Worlds, FString& Folder);
	/** Whether all the words are in the text. */
	bool Matches(const FString& Text, const FString& Words);

	/** A tile view needs a row around each tile. This one shows only its content. */
	template <typename T>
	TSharedRef<ITableRow> Tile(const TSharedRef<STableViewBase>& Owner, const TSharedRef<SWidget>& Content)
	{
		static const FTableRowStyle Plain = FTableRowStyle().SetEvenRowBackgroundBrush(FSlateNoResource()).SetOddRowBackgroundBrush(FSlateNoResource());
		return SNew(STableRow<T>, Owner).Style(&Plain).ShowSelection(false).Padding(4) [ Content ];
	}
}

/** What the pawn has to say while its screen is up, because the HUD that shows it otherwise is hidden then. */
class SBlueprintMessage : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SBlueprintMessage) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, FDesignerScreens& InScreens, EScreen InMine);

private:
	void Hear(const FJsonObject& Reply);
	bool HasNews() const;

	FDesignerScreens* Screens = nullptr;
	EScreen Mine;
	/** The message that the HUD has shown already. */
	FString Old;
	bool bFailed = false;
};

/** Colours from left to right, for behind a slider. */
class SBlueprintGradient : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SBlueprintGradient) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, TFunction<TArray<FLinearColor>()> InColors);
	virtual int32 OnPaint(const FPaintArgs& Args, const FGeometry& Geometry, const FSlateRect& Culling, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle& Look, bool bParentEnabled) const override;
	virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D(100, 14); }

private:
	TFunction<TArray<FLinearColor>()> Colors;
};
