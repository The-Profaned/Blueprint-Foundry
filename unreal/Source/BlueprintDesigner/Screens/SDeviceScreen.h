#pragma once

#include "CoreMinimal.h"
#include "SBlueprintScreens.h"

/** What a priority merger, valve, power switch, station, light, light panel, portal or AWESOME Sink is set to. Each shows only what it has. */
class SDeviceScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SDeviceScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** The helper told about the part again. */
	void Fill();

protected:
	virtual void Escape() override;

private:
	const FJsonObject& Now() const;
	/** One of a few values of a setting, next to each other. `Set` changes only what it is about. */
	TSharedRef<SWidget> Choices(const FString& Called, const TArray<FText>& Names, TFunction<int32()> Get, TFunction<void(FJsonObject&, int32)> Set);
	TSharedRef<SWidget> Priorities();
	/** The flow of a valve or the intensity of a light, with a slider and a field. No part has both. */
	TSharedRef<SWidget> Amount(double Least, double Most, const FText& Unit);
	/** The name of a switch or portal, with at most so many letters. Zero is for no limit. */
	TSharedRef<SWidget> Name(int32 Most, const FText& Hint);
	/** Asks the helper to change what `Fill` puts into the request. */
	void Send(TFunction<void(FJsonObject&)> Change);
	void SetAmount(double To, double Least, double Most);

	/** The numbers under the settings. Nothing in them takes a click, so they are made anew each time. */
	void FillReadings();

	TSharedPtr<SVerticalBox> Rows, Numbers;
	TSharedPtr<class SEditableTextBox> NameField;
	/** The name as far as it is typed, and what the helper calls it. */
	FString NameText, NameIs;
	/** The settings that the rows are for. */
	TArray<FString> Built;
	/** What the amount is called in the helper's answer, and in the tags here. */
	FString AmountField, AmountTag;
	/** The amount on screen, which runs ahead of the part's while the slider is dragged. */
	double Shown = 0;
};
