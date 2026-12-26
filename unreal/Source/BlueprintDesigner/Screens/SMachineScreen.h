#pragma once

#include "CoreMinimal.h"
#include "SBlueprintScreens.h"

/** What one machine makes, how fast, and what that takes. */
class SMachineScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SMachineScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** The helper told about the machine again. */
	void Fill();
	/** Clears what was left from the machine before. */
	void Reset();
	/** What to know about the last change, such as a missing belt. */
	void Note(const FJsonObject& Changed);

protected:
	virtual void Escape() override;

private:
	TSharedRef<SWidget> Recipes();
	TSharedRef<SWidget> Work();
	TSharedRef<SWidget> Speed();
	/** `Set` gets the number that was typed. */
	TSharedRef<SWidget> NumberField(FName Called, TFunction<double()> Get, TFunction<void(double)> Set, const FText& Unit);
	/** One of the places for power shards or Somersloops. */
	TSharedRef<SWidget> Socket(FName Called, const TCHAR* Item, TFunction<bool()> IsFull, TFunction<void()> Do);
	void ListRecipes();
	void ListWork();
	void ListFuels();
	void ListSloops();
	TSharedRef<SWidget> Flow(const FScreenFlow& Item) const;
	/** A rate of the machine at the speed on screen. */
	double AtSpeed(double Rate) const;

	const FScreenMachine& Machine() const;
	const FScreenRecipe* Chosen() const;
	/** Whether what Machine says is still so. Not while the helper is changing it. */
	bool IsSettled() const;
	void SetRecipe(const FString& Recipe);
	void SetPercent(double To);
	void SetSloops(int32 To);
	void Pause(bool bTo);

	/** The speed on screen, which runs ahead of the machine's while the slider is dragged. */
	double Percent = 100;
	/** The same for the Somersloops, because the second of two quick clicks takes one out again. */
	int32 Sloops = 0;
	FString Words, Notes;
	TSharedPtr<class SEditableTextBox> SearchField;
	/** Just opened, so the list still has to go to the recipe in use. */
	bool bFresh = false;
	TSharedPtr<class SScrollBox> RecipeScroll;
	TSharedPtr<SVerticalBox> RecipeRows, WorkRows;
	TSharedPtr<class SHorizontalBox> SloopRow;
};
