#pragma once

#include "CoreMinimal.h"
#include "SBlueprintScreens.h"

/** What one sign shows: its layout, texts, icons and colors, how bright it is and whether it shines. */
class SSignScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SSignScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** Starts with the sign that the player looks at. */
	void Open();

protected:
	virtual void Escape() override;
	virtual bool CustomPrepass(float LayoutScaleMultiplier) override;

private:
	TSharedRef<SWidget> Looks();
	TSharedRef<SWidget> Settings();
	/** The texts and icons that the layout has room for. */
	void ListFields();
	TSharedRef<SWidget> TextField(const FString& Name);
	TSharedRef<SWidget> IconField(const FString& Name);
	/** The sign itself and all its layouts, as they look now. */
	void Draw();
	/** One of a few numbers to choose from. */
	TSharedRef<SWidget> Numbers(const TCHAR* Field, const TArray<FText>& Names);
	/** The `texts` or `icons` that the layout has room for. */
	TArray<FString> InLayout(const TCHAR* List) const;

	void Touch();
	/** Gives the changes to the helper. Everything since the last time is one step to undo. */
	void Send();
	void Leave();

	/** The sign as the helper's `sign` takes it. It runs ahead of the blueprint while the person types.
	 *  Null before the first sign. It stays when the screen closes, because the mouse can still be dragging a color. */
	TSharedPtr<FJsonObject> Now;
	FString Id, Type;
	bool bTouched = false;
	/** The pictures or the fields are out of date. The next prepass makes them again, because what was clicked may be among them. */
	bool bDraw = false, bList = false;
	/** Which of the colors is being mixed. */
	FString Color;

	TSharedPtr<class SBox> Preview;
	TSharedPtr<SWrapBox> Layouts;
	TSharedPtr<SVerticalBox> Fields;
	TSharedPtr<class SIconPicker> Icons;
	TSharedPtr<class SColorMix> Mix;
};
