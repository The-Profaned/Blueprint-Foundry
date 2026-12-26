#pragma once

#include "BuildHands.h"
#include "CoreMinimal.h"
#include "ScreenData.h"
#include "Widgets/SCompoundWidget.h"

class FDesignerScreens;
class SBox;
class SEditableTextBox;
class SIconPicker;
class SScrollBox;
class SVerticalBox;

/** The menu to choose parts from, the one with paint and materials, and the one with saved blueprints. */
class SBuildMenu : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SBuildMenu) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens);

	virtual bool SupportsKeyboardFocus() const override { return true; }
	virtual FReply OnFocusReceived(const FGeometry& Geometry, const FFocusEvent& Event) override;
	virtual bool CustomPrepass(float LayoutScaleMultiplier) override;
	virtual FReply OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;
	virtual FReply OnKeyDown(const FGeometry& Geometry, const FKeyEvent& Event) override;
	virtual FReply OnKeyUp(const FGeometry& Geometry, const FKeyEvent& Event) override;
	virtual FReply OnPreviewMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event) override;
	virtual FReply OnMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event) override;
	virtual FReply OnMouseButtonDoubleClick(const FGeometry& Geometry, const FPointerEvent& Event) override;
	virtual FReply OnMouseWheel(const FGeometry& Geometry, const FPointerEvent& Event) override;

	/** The mouse may have left the tile that is still shown on the right. */
	const FHandItem& ToPlace() const { return Over.IsEmpty() ? Shown : Over; }

private:
	bool IsCustomizer() const { return Page == TEXT("customize"); }
	bool IsBlueprints() const { return Page == TEXT("blueprints"); }
	/** Starts the page that the hands ask for, with an empty search. */
	void Open();
	void TakeCatalog();
	void TakeAbout();
	void TakeWorlds();
	/** Makes the rail and the lists of blueprints again. */
	void ListWorlds();
	void ClearSearch();
	/** Shows the list for the page, category and search. */
	void Refresh();
	void ShowDetail();
	/** The same for a saved blueprint. Without a path it says what to do. */
	void ShowBlueprint(const FScreenBlueprint& Blueprint);
	/** The cogwheel of a blueprint was clicked, and nothing is chosen yet. */
	bool IsChanging() const { return !Changing.IsEmpty() || !Deleting.IsEmpty(); }
	void StopChanging();

	FReply OpenPage(FString Tab);
	FReply ChooseCategory(FString Name);
	FReply ChooseWorld(FString Name);
	/** With the first of its categories. */
	void GoToWorld(const FString& Name);
	const FScreenWorld* ItsWorld() const;
	/** Changes the categories of the chosen world. `Id` is a category or subcategory, or empty. */
	void Sort(const FString& Id, TFunctionRef<void(class FJsonObject&)> Fill);
	/** Of a category or subcategory. */
	FString NameOf(const FString& Id) const;
	void ChooseIcon(const FScreenShelf& Its);
	/** Whether a name or the search for an icon is being typed. */
	bool IsNaming() const;
	void FocusSoon(const TSharedPtr<SWidget>& Widget);
	FReply ChooseMaterial(FScreenGroup Group, FString Material, TWeakPtr<SBox> Tiles);
	FReply Take(FHandItem Item);
	FReply TakeBlueprint(FString Path);
	void Hover(FHandItem Item);
	void Unhover(FHandItem Item);

	/** The list for the page and category, made the first time. */
	TSharedRef<SWidget> View();
	TSharedRef<SWidget> PartsOf(const FScreenCategory& Shelf);
	TSharedRef<SWidget> PartsOf(const FScreenGroup& Group);
	TSharedRef<SWidget> Paints();
	TSharedRef<SWidget> Results();
	/** The blueprints of every world with these words in their names. */
	TSharedRef<SWidget> Blueprints(const FString& Words);
	/** Those in the chosen category. */
	TSharedRef<SWidget> Blueprints(const FScreenWorld& Its);
	/** What can be changed about the category itself. */
	TSharedRef<SWidget> EditLine(const FScreenShelf& Its);
	TSharedRef<SWidget> NameField(const FString& Id, const FString& Called);
	TSharedRef<SWidget> ShelfRow(const FString& In, const FScreenShelf& Its);
	/** What is dropped on it goes to `Id`. */
	TSharedRef<SWidget> DropOn(const FString& In, const FString& Id, const TSharedRef<SWidget>& Content);
	TSharedRef<SWidget> Tile(const FScreenBlueprint& Blueprint, const FString& In);
	TSharedRef<SWidget> TileOf(const FHandItem& Item, const FText& Name);
	TSharedRef<SWidget> HotbarLine(const FHandItem& Item);
	TSharedRef<SWidget> Grid(const TArray<FHandItem>& Items, bool bFullNames = false);
	TSharedRef<SWidget> Tile(const FHandItem& Item, bool bFullName);
	/** Where it is in the hotbar's row, or INDEX_NONE. */
	int32 SlotWith(const FHandItem& Item) const;

	/** Owns this widget, so it outlives it. */
	FDesignerScreens* Screens = nullptr;
	/** "build", "customize" or "blueprints", as in FHandsState::Tab. */
	FString Page;
	FString Category = TEXT("Production"), Query;
	/** The worlds that have blueprints, that of the open one first, and the chosen one. The folder is empty until the helper has answered. */
	FScreenWorlds Saved;
	/** The chosen category goes by its id, which is empty for what isn't in any. */
	FString World, ShelfId;
	/** What was just added, whose name is the next thing to type. */
	FString ToName;
	bool bEditing = false;
	/** The rail and the lists of blueprints don't show Saved yet. */
	bool bStale = false;
	/** The path of the blueprint whose cogwheel was clicked, and of the one that the person is asked about. */
	FString Changing, Deleting;
	/** Esc leaves the name as it was. */
	bool bForgetName = false;
	/** The material chosen in each group, by the group's name. */
	TMap<FString, FString> Chosen;
	TArray<FString> SwatchIds;
	/** The lists made so far, by category or world. Each keeps its scroll position. The customizer's is under its page's name. */
	TMap<FString, TSharedRef<SWidget>> Views;
	/** Under the mouse now, the last one that was, and what Enter takes. */
	FHandItem Over, Shown, First;
	/** Shown stays, whatever the mouse passes, until its choices are made. */
	bool bKept = false;
	/** What Enter takes among the blueprints. */
	FString FirstPath;
	/** The key that is down has done its work, so what it types is not for the search. */
	bool bEatCharacters = false;

	TSharedPtr<SVerticalBox> Rail;
	TSharedPtr<SScrollBox> WorldRail, BlueprintList;
	TSharedPtr<SIconPicker> Icons;
	TSharedPtr<SEditableTextBox> Search;
	TSharedPtr<SBox> List, Detail;
};
