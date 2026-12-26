#pragma once

#include "BuildHands.h"
#include "CoreMinimal.h"
#include "Widgets/SCompoundWidget.h"

class FDesignerScreens;
class STextBlock;
class SVerticalBox;

/** The crosshair, the hotbar, what is in hand with its cost and problems, and messages. */
class SDesignerHud : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SDesignerHud) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** Lists are filled again here, and only when what they show has changed. Tick comes after the sizes are known, so it would draw every change once in the old layout. */
	virtual bool CustomPrepass(float LayoutScaleMultiplier) override;

private:
	TSharedRef<SWidget> MakeHotbar();
	TSharedRef<SWidget> MakeSlot(int32 Slot);
	TSharedRef<SWidget> MakeHand();
	/** The lists that CustomPrepass fills. */
	void FillCost();
	/** A part, swatch or saved blueprint. */
	const FHandItem& InHand() const;
	void FillIssues();
	void FillModes();
	/** The name of a key, or of the controller's button while that is used. */
	TAttribute<FText> Either(const TAttribute<FText>& Key, const TAttribute<FText>& Button) const;
	void FillKeys();
	FString FactsNow() const;
	TArray<FString> IssuesNow() const;
	/** The build modes of what is in hand, and which it is in. */
	const TArray<FString>& ModesNow() const;
	int32 ModeNow() const;
	/** The list of them is up, to choose with the wheel. */
	bool IsChoosingMode() const;

	/** Owns this widget, so it outlives it. */
	FDesignerScreens* Screens = nullptr;

	TSharedPtr<SVerticalBox> CostRows, IssueRows, ModeRows, KeyRows;
	TSharedPtr<STextBlock> NameText, FactsText, HintText, MessageText;
	TSharedPtr<SWidget> Toast;

	/** What the lists and texts show now. */
	TArray<FHandCost> ShownCost;
	/** Whether the cost was filled in small. */
	bool bSmallCost = false;
	TArray<FString> ShownIssues, ShownModes, ShownSlots;
	FString ShownName, ShownFacts, ShownHint, ShownMessage;
	uint32 ShownKeys = MAX_uint32;
	int32 ShownRow = 0;

	/** What the lambdas read, worked out once in each frame. */
	int32 SlotInHand = INDEX_NONE;
	/** 1 when the hotbar has just gone to another row, back to 0 within a second. */
	float RowGlow = 0;
	/** The slot that has just got something, and the same for it. */
	int32 NewSlot = INDEX_NONE;
	float SlotGlow = 0;
	double RowUntil = 0, SlotUntil = 0, ToastUntil = 0;
	int32 ShownMessages = 0;
	float ToastOpacity = 0;
};
