#pragma once

#include "CoreMinimal.h"
#include "SBlueprintScreens.h"

struct FScreenOutput;

/** What a smart or programmable splitter lets through each of its outputs. */
class SSplitterScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SSplitterScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** Starts with the splitter that the player looks at. */
	void Open();
	/** The helper told about the splitter again. */
	void Fill();

protected:
	virtual void Escape() override;
	virtual bool CustomPrepass(float LayoutScaleMultiplier) override;

private:
	void ListSides();
	TSharedRef<SWidget> Side(const FScreenOutput& Output);
	TSharedRef<SWidget> Row(const FScreenOutput& Output, int32 At);
	/** Lets the person choose an item or a rule for this place in the output's list, or for a new one after the last. */
	void Ask(const FScreenOutput& Output, int32 At);
	void Send(int32 Output, const TArray<FString>& Items);

	/** The rows are out of date. The next prepass makes them again, because what was clicked is among them. */
	bool bList = false;
	TSharedPtr<class SHorizontalBox> Sides;
	TSharedPtr<class SPicker> Items;
};
