#pragma once

#include "CoreMinimal.h"
#include "KitView.h"
#include "SBlueprintScreens.h"
#include "ScreenData.h"

/** Turns the open blueprint, a straight piece of railroad, into a kit: a list of pieces to choose from, a look at each, and saving them. */
class SKitScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SKitScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** It comes up. The kit is made anew each time, because the straight may have changed. */
	void Open();
	/** It goes away, for whatever reason. */
	void Close();

	virtual void Tick(const FGeometry& Geometry, double Now, float DeltaSeconds) override;
	virtual FReply OnKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;

protected:
	virtual void Escape() override;
	virtual void ControlS() override;

private:
	/** What the player wants of the pieces. What isn't set is up to the helper. */
	struct FWishes
	{
		bool bSingle = false;
		TOptional<double> Slope;
		TOptional<int32> Mark;
		TArray<double> Turns;
	};
	enum class EAsk : uint8 { None, Kit, Save, Piece };

	TSharedRef<SWidget> Panel();
	TSharedRef<SWidget> Wishes();
	TSharedRef<SWidget> Saving();
	TSharedRef<SWidget> Caption();
	TSharedRef<SWidget> Row(const FScreenKitPiece& Piece);
	/** Ticks all of these, or none when all are ticked. */
	TSharedRef<SWidget> AllOrNone(FName Called, TFunction<TArray<FString>()> Ids);

	void Hear(const FJsonObject& Reply);
	void Wish(TFunctionRef<void(FWishes&)> Change);
	void ListPieces();
	void ListFolders();
	/** Shows this one. */
	void Choose(const FString& Id);
	/** Brings the one on screen into sight in the list. */
	void Reveal();
	void SetTicked(const FString& Id, bool bOn);
	void Save(bool bReplace);

	const FScreenKitPiece* Piece(const FString& Id) const;
	FString FileName() const { return Name.TrimStartAndEnd(); }
	FString NameProblem() const;
	bool CanSave() const;
	bool IsMaking() const { return bAskKit || Asked == EAsk::Kit; }
	bool IsRoad() const { return !Kit.Pieces.IsEmpty() && Kit.Straight.Tracks == 0; }

	TUniquePtr<FKitView> View;
	FScreenKit Kit;
	/** What Kit was made with, and what is wanted now. */
	/** Those of the kit in the list, those that were asked for last, and those on screen, which may have changed since. */
	FWishes Made, Sent, Wanted;
	/** The pieces that are saved, by id. */
	TSet<FString> Ticked;
	/** What the player ticked or not, by id. It also counts for the next kit. */
	TMap<FString, bool> Chosen;
	/** Keep the two kits' selections and output names separate. */
	TMap<FString, bool> OtherChosen;
	TOptional<FString> OtherName;
	/** The one on screen, or about to be. */
	FString Shown;

	/** What the helper is still to be asked, one after another, so that only the last wish is made. */
	bool bAskKit = false, bAskPiece = false, bAskSave = false, bReplaces = false;
	/** What it is working on. */
	EAsk Asked = EAsk::None;

	/** FirstName is the one it had before the player typed another. */
	FString Name, FirstName, Folder;
	/** Until then, it goes where the straight is saved. */
	bool bFolderChosen = false;
	/** What came of saving. */
	FText Said;
	/** What went wrong last in here. */
	FString Failure;
	/** Files to ask about before they are replaced. */
	TArray<FString> Asking;

	TSharedPtr<class SScrollBox> List;
	/** The pieces that are listed, with the line and column of each. */
	struct FRow
	{
		FString Id;
		int32 Line = 0, Column = 0;
		TSharedPtr<SWidget> Widget;
	};
	TArray<FRow> Rows;
	/** The groups whose pieces are in sight. While searching, all are. */
	TSet<FString> Unfolded;
	FString Search;
	TSharedPtr<class SEditableTextBox> NameField, SearchField;
	TSharedPtr<SVerticalBox> Notes, Marks;
	TSharedPtr<SWrapBox> FolderChoices, Cost;
	TSharedPtr<SWidget> Left;
};
