#pragma once

#include "BuildHands.h"
#include "CoreMinimal.h"
#include "SBlueprintScreens.h"

/** One field that finds a part to take in hand, and works out sums. */
class SQuickSearch : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SQuickSearch) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** Starts with an empty field. */
	void Open();

	virtual FReply OnFocusReceived(const FGeometry& Geometry, const FFocusEvent& Event) override;
	virtual FReply OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;
	virtual FReply OnKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;
	virtual FReply OnKeyUp(const FGeometry& Geometry, const FKeyEvent& Event) override;
	virtual FReply OnPreviewMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event) override;

protected:
	virtual void Escape() override;

private:
	/** Shows what the text finds and comes to. */
	void Fill();
	TSharedRef<SWidget> Row(int32 At);
	void Take(int32 At);

	FString Typed, Sum;
	/** Under the results: why there are none, or how many more there are. */
	FText Note;
	/** What the list shows, and which one Enter takes. */
	TArray<FHandItem> Found;
	int32 Chosen = 0;
	/** The key that is down has done its work, so what it types is not for the field. */
	bool bEatCharacters = false;
	TSharedPtr<SEditableTextBox> Field;
	TSharedPtr<SVerticalBox> Rows;
};
