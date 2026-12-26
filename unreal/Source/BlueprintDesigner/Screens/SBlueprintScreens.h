#pragma once

#include "CoreMinimal.h"
#include "PlaySettings.h"
#include "ScreenData.h"
#include "Widgets/SCompoundWidget.h"

class FDesignerScreens;
class FJsonObject;
struct FKeyAction;
struct FPadAction;
class ITableRow;
class SEditableTextBox;
class SMultiLineEditableTextBox;
class STableViewBase;
class SVerticalBox;
class SWrapBox;
enum class EScreen : uint8;
template <typename ItemType> class STileView;

/** Keeps the keyboard wherever a click lands, and takes its keys before the text fields do. */
class SBlueprintScreen : public SCompoundWidget
{
public:
	virtual bool SupportsKeyboardFocus() const override { return true; }
	virtual FReply OnMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event) override;
	virtual FReply OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;

protected:
	virtual void Escape() = 0;
	virtual void ControlS() {}
	/** Gives the keyboard to `Widget` once it can be seen, or to the screen itself for null. */
	void FocusSoon(const TSharedPtr<SWidget>& Widget = nullptr);

	/** Owns this widget, so it outlives it. */
	FDesignerScreens* Screens = nullptr;
};

/** Opens one of the person's blueprints, or starts a new one. */
class SOpenScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SOpenScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** Asks what to do with the changes before `Do` loses them. */
	void AskFirst(const TFunction<void()>& Do);
	/** Enter keeps the blueprint that the person is asked about. */
	virtual FReply OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;

protected:
	virtual void Escape() override;

private:
	TSharedRef<SWidget> Left();
	TSharedRef<SWidget> Right();
	TSharedRef<ITableRow> MakeCard(TSharedPtr<FScreenBlueprint> Blueprint, const TSharedRef<STableViewBase>& Owner);
	void ListSizes();
	void ListWorlds();
	void ListCards();
	FText EmptyText() const;

	void Hear(const FJsonObject& Reply);
	void Leave(EScreen To);

	TSharedPtr<SVerticalBox> Sizes;
	TSharedPtr<SWrapBox> WorldChoices;
	TSharedPtr<SEditableTextBox> SearchField;
	TSharedPtr<STileView<TSharedPtr<FScreenBlueprint>>> List;
	TArray<TSharedPtr<FScreenBlueprint>> Cards;
	FString World, Search;
	bool bHeardWorlds = false;

	/** What the question on screen is about. There is no question while this is empty. */
	TFunction<void()> Next;
	/** The file that the person is asked about before it is deleted. Empty without that question. */
	FString Deleting;
};

/** The open blueprint's name, description, icon, colour and size, what it costs, what is wrong with it, and saving it. */
class SSetupScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SSetupScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);
	/** Goes to another screen, with what was typed so far. */
	void Leave(EScreen To);

protected:
	virtual void Escape() override;
	virtual void ControlS() override;

private:
	struct FSettings
	{
		FString Description, Icon;
		int32 IconId = 0;
		FLinearColor Color = FLinearColor::Black;
		int32 Mark = 0;
	};

	TSharedRef<SWidget> NameAndPlace();
	TSharedRef<SWidget> Looks();
	TSharedRef<SWidget> CostAndProblems();

	void Hear(const FJsonObject& Reply);
	void HearAbout();
	/** Puts the blueprint's settings in the fields. */
	void Fill();
	/** Sends the helper what was changed since the last time. */
	void Send();

	void ListFolders();
	/** What the blueprint can go into in the world it is saved in. */
	void ListCategories();
	void ListSizes();
	void ListCost();
	void ListProblems();

	void SetMark(int32 To);

	FString FileName() const { return Name.TrimStartAndEnd(); }
	FString Path() const;
	/** Why the file can't have this name. Empty when it can. */
	FString NameProblem() const;
	bool CanSave() const;
	/** The world of Folder, or null when that is another folder. */
	const FScreenWorld* World() const;
	/** Puts the blueprint that was just saved in the chosen category. */
	void Sort();
	void Save(const FString& To, bool bReplace);

	/** The fields show the open blueprint. False from when the screen closes until the next answer. */
	bool bFilled = false;
	/** The person changed something since the screen opened, so no late answer may fill the fields again. */
	bool bTouched = false;
	FSettings Now, Sent;
	FString Name, FirstName, Folder;

	/** The file that is being saved, the one to ask about, and the last one that was saved from this blueprint. */
	FString Saving, Asking, Saved;
	/** How many problems there were before the size changed, and how many the new size added. */
	TOptional<int32> ProblemsBefore;
	int32 MoreProblems = 0;

	/** The id of the subcategory or category that is chosen, or empty. Until the person chooses, it is the one that the open blueprint is in. */
	FString Category;
	bool bCategoryChosen = false;
	TSharedPtr<SEditableTextBox> NameField;
	TSharedPtr<SMultiLineEditableTextBox> DescriptionField;
	TSharedPtr<SWrapBox> FolderChoices, CategoryChoices;
	TSharedPtr<SVerticalBox> Sizes, Cost, Problems;
	TSharedPtr<class SIconPicker> Icons;
	TSharedPtr<class SColorMix> Mix;
};

/** How the program draws, and its window. */
class SOptionsScreen : public SBlueprintScreen
{
public:
	SLATE_BEGIN_ARGS(SOptionsScreen) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);

protected:
	virtual void Escape() override;

private:
	TSharedRef<SWidget> Program();
	TSharedRef<SWidget> Controls();
	TSharedRef<SWidget> Keys();
	TSharedRef<SWidget> Controller();
	TSharedRef<SWidget> Buttons();
	TSharedRef<SWidget> OnScreen();
	template <typename Type> TSharedRef<SWidget> Changes(const FString& Called, TConstArrayView<Type> All, TArray<FStringView> Left, TArray<FStringView> Right, TFunction<FText()> Said, TFunction<bool()> IsAnyChanged, TFunction<void()> Reset);
	TSharedRef<SWidget> ChangeRow(const FKeyAction& Action);
	TSharedRef<SWidget> ChangeRow(const FPadAction& Action);
	TSharedRef<SWidget> ChangeRow(const FString& Called, const FString& Name, const TCHAR* Does, const TAttribute<FText>& Now, const FText& Press,
		TFunction<bool()> IsAsking, TFunction<bool()> IsShared, TFunction<bool()> IsUsual, TFunction<void()> Ask, TFunction<void()> Reset);
	TSharedRef<SWidget> Building();
	TSharedRef<SWidget> PreviewColors();
	/** A slider with a number that can be typed too. */
	TSharedRef<SWidget> Amount(FName Called, double Least, double Most, double Step, double FPlaySettings::* Which);
	/** The usual color of a preview, and the one in use. */
	FLinearColor& Color(FPlaySettings& From) const;

	/** Which one is on screen. */
	int32 Page = 0;
	/** The folder in use, or what came of choosing another. */
	FString Models;
	/** Which color of a preview is being mixed: fits, overlaps, blocked or dismantle. */
	int32 Preview = 0;
	TSharedPtr<class SColorMix> Mix;
};
