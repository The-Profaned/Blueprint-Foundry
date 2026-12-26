#pragma once

#include "CoreMinimal.h"
#include "SBlueprintScreens.h"

struct FScreenFloor;

/** The name, icon and color of each floor of a personnel elevator, and its music. */
class SElevatorScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SElevatorScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** Starts with the floor whose stop the player looks at, or the lowest one. */
	void Open();
	/** The helper told about the elevator again. */
	void Fill();

protected:
	virtual void Escape() override;
	virtual bool CustomPrepass(float LayoutScaleMultiplier) override;

private:
	TSharedRef<SWidget> Settings();
	void List();
	/** The icon of a floor in its color. */
	TSharedRef<SWidget> Icon(const FString& Id, float Size) const;
	FScreenFloor* Find(const FString& Id) const;
	void Choose(const FString& Id);
	/** Gives one setting of the chosen floor to the helper, which has it in Machine already. */
	void Send(const TCHAR* Field);
	void SetIcon(int32 To);

	/** The chosen floor, by the id of its stop. */
	FString Floor;
	/** Its name, as far as it is typed. */
	FString Name;
	/** The rows are out of date. The next prepass makes them again, because what was clicked is among them. */
	bool bList = false;
	TSharedPtr<class SScrollBox> Rows;
	TSharedPtr<class SWrapBox> Songs;
	TSharedPtr<class SEditableTextBox> NameField;
	TSharedPtr<class SColorMix> Mix;
	TSharedPtr<class SIconPicker> Icons;
};
