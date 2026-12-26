#pragma once

#include "CoreMinimal.h"
#include "Input/Events.h"
#include "Input/Reply.h"
#include "Widgets/DeclarativeSyntaxSupport.h"
#include "Widgets/SCompoundWidget.h"

class SBox;
class SScrollBox;
class SVerticalBox;
class UDesignTools;
class UWorld;
template <typename NumericType>
class SSpinBox;

/** The tools that change several parts, or the whole design, at once: tiers, recipes, mirroring, repeating and moving. */
class SDesignPanel : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SDesignPanel) {}
		SLATE_ARGUMENT(TWeakObjectPtr<UDesignTools>, Tools)
		/** The mouse should look around again: Tab was pressed in the panel, or parts were picked up. */
		SLATE_EVENT(FSimpleDelegate, OnLeave)
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs);
	virtual ~SDesignPanel() override;

	virtual FReply OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;
	virtual void OnMouseEnter(const FGeometry& Geometry, const FPointerEvent& Event) override;
	virtual void OnMouseLeave(const FPointerEvent& Event) override;
	// Whatever lands between the buttons would otherwise reach the world behind the panel.
	virtual FReply OnMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event) override;
	virtual FReply OnMouseButtonUp(const FGeometry& Geometry, const FPointerEvent& Event) override;
	virtual FReply OnMouseButtonDoubleClick(const FGeometry& Geometry, const FPointerEvent& Event) override;
	virtual FReply OnMouseWheel(const FGeometry& Geometry, const FPointerEvent& Event) override;

private:
	/** Takes over what changed. The number fields stay as they are, so typing goes on undisturbed. */
	void Refresh();
	void FillNotes();
	void FillChoices();
	void SuggestSpacing();
	void SetDirection(const FString& Next);
	FText Summary() const;
	/** Where the only selected part is. The fields always show what it is now, except while typing. */
	TSharedRef<SWidget> ExactTools();
	TSharedRef<SWidget> MirrorTools();
	TSharedRef<SWidget> RepeatTools();
	TSharedRef<SWidget> MoveTools();
	TSharedRef<SWidget> LinkTools();
	void FillLink();

	TWeakObjectPtr<UDesignTools> Tools;
	FSimpleDelegate OnLeave;
	FDelegateHandle Changed;
	TSharedPtr<SVerticalBox> NoteList;
	TSharedPtr<SVerticalBox> ChoiceList;
	TSharedPtr<SVerticalBox> LinkList;
	TSharedPtr<SBox> SecondField, LinkTitle;
	TSharedPtr<SScrollBox> Scroll;
	/** What LinkList and SecondField show. */
	FString ShownLink, ShownSaved;
	TSharedPtr<SSpinBox<double>> SpacingField;
	/** What ChoiceList shows, so that an open menu closes only when something in it changed. */
	FString ShownChoices;

	// What the person last chose.
	FString MirrorAxis = TEXT("x");
	/** A sign and an axis, such as "+x". */
	FString Direction = TEXT("+x");
	int32 Copies = 1;
	double SpacingMeters = 8;
	/** The suggestion that SpacingField took over last, in cm. */
	double TakenSpacing = 0;
	bool bPointerInside = false;
	bool bSpacingAsked = false;
	/** The spacing is the person's own, so the suggestion for the same parts doesn't replace it. */
	bool bSpacingTyped = false;
	FVector MoveMeters = FVector::ZeroVector;
	double MoveDegrees = 0;
	/** The path of the blueprint to link up with, or empty for this one once more. */
	FString Second;
	FString LinkSide = TEXT("+x");
	FString LinkTurn = TEXT("0");
};

/** Shows the panel at the right of the screen. Keep the result to take it away again. */
TSharedPtr<SWidget> AddDesignPanel(UWorld& World, UDesignTools& Tools, FSimpleDelegate OnLeave);
void RemoveDesignPanel(UWorld& World, TSharedPtr<SWidget>& Panel);
