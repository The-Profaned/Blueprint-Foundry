#pragma once

#include "CoreMinimal.h"
#include "ScreenData.h"
#include "Widgets/SCompoundWidget.h"

class FDesignerScreens;
class FPictures;
class ITableRow;
class SEditableTextBox;
class STableViewBase;
class SWidget;
class SWrapBox;
template <typename ItemType> class STileView;

/** One of the things to choose from. */
struct FPick
{
	FString Id, Name;
	/** The game's path to its picture. Without one it shows its name. */
	FString Picture;
	/** Which of the kinds it is, if there are any. */
	FString Kind;
	/** For its tooltip, under the name. */
	FString About;
};

/** Many things with a picture, in front of the screen that needs one of them. It shows only while it asks. */
class SPicker : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SPicker) {}
		/** The screen's name, which the tags start with. */
		SLATE_ARGUMENT(FString, Screen)
		SLATE_ARGUMENT(FText, Title)
		/** What it says when a search finds nothing. */
		SLATE_ARGUMENT(FText, Nothing)
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FPictures>& InPictures);
	/** Lets the person choose, with an edge around `InChosen`. `Kinds` are choices that narrow the list, by the id and the words. */
	void Ask(TArray<FPick> InAll, const TArray<TPair<FString, FText>>& Kinds, const FString& InChosen, TFunction<void(const FString&)> InDo);
	bool IsAsking() const { return bool(Do); }
	/** Clears the search, or closes when there is none. */
	void Escape();
	void Close() { Do = nullptr; }
	/** Where typing should go. */
	TSharedPtr<SWidget> Field() const;

private:
	TSharedRef<ITableRow> MakeTile(TSharedPtr<FPick> Pick, const TSharedRef<STableViewBase>& Owner);
	void Fill();

	TSharedPtr<FPictures> Pictures;
	/** The kind stays for the next time, as long as that has it too. */
	FString Screen, Kind, Words, Chosen;
	TFunction<void(const FString&)> Do;
	TArray<FPick> All;
	TArray<TSharedPtr<FPick>> Shown;
	TSharedPtr<SEditableTextBox> Search;
	TSharedPtr<SWrapBox> KindChoices;
	TSharedPtr<STileView<TSharedPtr<FPick>>> List;
};

/** All of the game's icons. */
class SIconPicker : public SPicker
{
public:
	SLATE_BEGIN_ARGS(SIconPicker) {}
		SLATE_ARGUMENT(FString, Screen)
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, FDesignerScreens& InScreens);
	/** `Only` is one of the game's kinds of icon, or empty for all of them. */
	void Ask(int32 InChosen, const FString& Only, TFunction<void(const FScreenIcon&)> InDo);

private:
	FDesignerScreens* Screens = nullptr;
};

/** Mixes a color from hue, saturation and brightness, or takes a color code or one of a few ready colors. */
class SColorMix : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SColorMix) : _Bright(false) {}
		/** The screen's name, which the tags start with. */
		SLATE_ARGUMENT(FString, Screen)
		/** Lets numbers be typed too, also for colors brighter than the screen can show, and mixes as the game does for signs. */
		SLATE_ARGUMENT(bool, Bright)
	SLATE_END_ARGS()

	/** `InSet` follows the sliders, and `InDone` comes when the person lets go. */
	void Construct(const FArguments& InArgs, TFunction<FLinearColor()> InGet, TFunction<void(const FLinearColor&)> InSet, TFunction<void()> InDone);
	/** The color was changed from outside. */
	void Read();

private:
	TSharedRef<SWidget> Slider(const TCHAR* Name, int32 Channel, float Most);
	void Take(const FLinearColor& Color);
	/** The numbers as people mix them, and back. */
	FLinearColor ToHsv(const FLinearColor& Color) const;
	FLinearColor FromHsv(const FLinearColor& Mix) const;
	FString Code() const;

	FString Screen;
	bool bBright = false;
	TFunction<FLinearColor()> Get;
	TFunction<void(const FLinearColor&)> Set;
	TFunction<void()> Done;
	/** Hue in degrees, saturation and brightness, kept apart because grey has no hue. */
	FLinearColor Hsv = FLinearColor::Black;
};
