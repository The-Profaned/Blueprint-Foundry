#include "SBuildMenu.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "DesignTools.h"
#include "Framework/Application/SlateApplication.h"
#include "Input/DragAndDrop.h"
#include "Misc/Paths.h"
#include "PlayKeys.h"
#include "PlaySettings.h"
#include "SBlueprintPieces.h"
#include "SPickers.h"
#include "Styling/AppStyle.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Layout/SUniformGridPanel.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
constexpr int32 TilesPerRow = 6, MostResults = 60;
constexpr float TileWidth = 132, TileHeight = 144, TileGap = 8, RailWidth = 168, DetailWidth = 288, DetailInside = 256;
/** The scroll bar stands in the last 12. */
constexpr float ListWidth = TilesPerRow * (TileWidth + TileGap) + 12;
/** Leaves the messages and the hotbar in sight. */
constexpr float RoomForMessage = 80, RoomForHotbar = 128;

TSharedRef<SScrollBox> MakeMenuList()
{
	return SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar()).ScrollBarThickness(FVector2f(6, 6)).ScrollBarPadding(0);
}

/** The key for a slot. The last one is on 0. */
bool IsMenuMaterial(const FHandItem& Item)
{
	return Item.Id.StartsWith(TEXT("material:"));
}

/** Concrete for Concrete Wall: the group says which kind of part it is. */
FString ShortMaterial(const FString& Material)
{
	int32 Space;
	return Material.FindLastChar(TEXT(' '), Space) ? Material.Left(Space) : Material;
}

bool IsMenuFinish(const FString& Swatch)
{
	return Swatch.Contains(TEXT("PaintFinishDesc_"));
}

FName MenuTagOf(const FHandItem& Item)
{
	FString Last = Item.Id;
	const bool bMaterial = IsMenuMaterial(Item);
	Item.Id.Split(bMaterial ? TEXT(":") : TEXT("."), nullptr, &Last, ESearchCase::CaseSensitive, ESearchDir::FromEnd);
	return FName((bMaterial ? TEXT("Material.") : Item.bSwatch ? TEXT("Swatch.") : TEXT("Part.")) + Last);
}

/** The kinds of parts that a swatch is chosen for, by their names in the helper. */
constexpr const TCHAR* NewPartGroups[][2] = {
	{TEXT("factory"), TEXT("Machines and all others")}, {TEXT("foundation"), TEXT("FICSIT foundations")}, {TEXT("concreteFoundation"), TEXT("Concrete foundations")},
	{TEXT("coatedFoundation"), TEXT("Coated concrete foundations")}, {TEXT("concreteWall"), TEXT("Concrete walls")}, {TEXT("pipe"), TEXT("Pipes")}};

/** A blueprint on its way to a category. Slate draws it in the window, without a window of its own. */
class FBlueprintDrag : public FDragDropOperation
{
public:
	DRAG_DROP_OPERATOR_TYPE(FBlueprintDrag, FDragDropOperation)

	FBlueprintDrag(const FString& InWorld, const FString& InName, const TSharedRef<SWidget>& Picture, const FVector2D& At) : World(InWorld), Name(InName), Place(At)
	{
		bCreateNewWindow = false;
		SAssignNew(Look, SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Line).Padding(8)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth() [ Picture ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0) [ Ui::Label(FText::FromString(Name)) ]
		];
	}
	virtual void OnDragged(const FDragDropEvent& Event) override { Place = FVector2D(Event.GetScreenSpacePosition()); }
	virtual TSharedPtr<SWidget> GetDefaultDecorator() const override { return Look; }
	virtual FVector2D GetDecoratorPosition() const override { return Place + FVector2D(12, 12); }

	const FString World, Name;

private:
	TSharedPtr<SWidget> Look;
	FVector2D Place;
};

/** Takes the blueprints of its world that are dropped on it. */
class SBlueprintDrop : public SCompoundWidget
{
public:
	SLATE_BEGIN_ARGS(SBlueprintDrop) {}
		SLATE_DEFAULT_SLOT(FArguments, Content)
		SLATE_ARGUMENT(FString, World)
		SLATE_ARGUMENT(TFunction<void(const FString&)>, OnTake)
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs)
	{
		World = InArgs._World;
		OnTake = InArgs._OnTake;
		ChildSlot
		[
			SNew(SOverlay)
			+ SOverlay::Slot() [ InArgs._Content.Widget ]
			+ SOverlay::Slot()
			[
				SNew(SImage).Image(Ui::Edge())
				.Visibility_Lambda([this] { return bOver && FSlateApplication::Get().IsDragDropping() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
			]
		];
	}
	virtual void OnDragEnter(const FGeometry& Geometry, const FDragDropEvent& Event) override { bOver = Dragged(Event).IsValid(); }
	virtual void OnDragLeave(const FDragDropEvent& Event) override { bOver = false; }
	virtual FReply OnDragOver(const FGeometry& Geometry, const FDragDropEvent& Event) override { return Dragged(Event) ? FReply::Handled() : FReply::Unhandled(); }
	virtual FReply OnDrop(const FGeometry& Geometry, const FDragDropEvent& Event) override
	{
		bOver = false;
		const TSharedPtr<FBlueprintDrag> Its = Dragged(Event);
		if (!Its) return FReply::Unhandled();
		OnTake(Its->Name);
		return FReply::Handled();
	}

private:
	TSharedPtr<FBlueprintDrag> Dragged(const FDragDropEvent& Event) const
	{
		const TSharedPtr<FBlueprintDrag> Its = Event.GetOperationAs<FBlueprintDrag>();
		return Its && Its->World == World ? Its : nullptr;
	}

	FString World;
	TFunction<void(const FString&)> OnTake;
	bool bOver = false;
};

/** A button that can be dragged away. */
class SBlueprintTile : public SButton
{
public:
	/** Slate doesn't say that the mouse left once something is dragged. */
	virtual void OnDragLeave(const FDragDropEvent& Event) override { OnMouseLeave(Event); }
};

/** A tab, a category or a material: one of a few, of which one is on. */
TSharedRef<SWidget> MenuTab(const TAttribute<FText>& Words, const TFunction<bool()>& IsOn, const FOnClicked& Click, const FString& Tag, int32 Size)
{
	return SNew(SButton).ButtonStyle(&Ui::FlatButton()).ContentPadding(0).IsFocusable(false).OnClicked(Click).Tag(FName(Tag))
	[
		SNew(SBorder).BorderImage(Ui::Box()).Padding(FMargin(12, Size == Ui::Small ? 4 : 8))
		.BorderBackgroundColor_Lambda([IsOn] { return IsOn() ? Ui::Line : FLinearColor::Transparent; })
		[
			SNew(STextBlock).Text(Words).Font(Ui::Font(Size))
			.ColorAndOpacity_Lambda([IsOn] { return IsOn() ? Ui::Accent : Ui::Text; })
		]
	];
}

TSharedRef<SWidget> MenuChoice(const FString& Words, const TFunction<bool()>& IsOn, const FOnClicked& Click, const FString& Tag, int32 Size = Ui::Body)
{
	return MenuTab(FText::FromString(Words), IsOn, Click, Tag, Size);
}

TSharedRef<SWidget> MenuWords(const FText& Words, float Width, const FLinearColor& Color = Ui::Muted, int32 Size = Ui::Body, bool bBold = false)
{
	const TSharedRef<STextBlock> Text = Ui::Label(Words, Size, Color, bBold);
	Text->SetWrapTextAt(Width);
	return Text;
}

TSharedRef<SWidget> MenuGroup(const TSharedRef<SWidget>& Name, const TSharedRef<SWidget>& Beside, const TSharedRef<SWidget>& Tiles)
{
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 8)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 16, 0) [ Name ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Beside ]
		]
		+ SVerticalBox::Slot().AutoHeight() [ Tiles ];
}

TSharedRef<SWidget> MenuHeading(const FString& Name)
{
	return Ui::Label(FText::FromString(Name), Ui::Heading, Ui::Text, true);
}

void AddMenuGroup(const TSharedRef<SScrollBox>& To, const FString& Name, const TSharedRef<SWidget>& Beside, const TSharedRef<SWidget>& Tiles)
{
	To->AddSlot().Padding(0, 0, 0, 16) [ MenuGroup(MenuHeading(Name), Beside, Tiles) ];
}
}

void SBuildMenu::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	bHasCustomPrepass = true;
	Screens->OnCatalog.AddSP(this, &SBuildMenu::TakeCatalog);
	Screens->OnAbout.AddSP(this, &SBuildMenu::TakeAbout);
	Screens->OnWorlds.AddSP(this, &SBuildMenu::TakeWorlds);

	const auto PageTab = [this](const TAttribute<FText>& Words, const FString& Tab)
	{
		return MenuTab(Words, [this, Tab] { return Page == Tab; }, FOnClicked::CreateSP(this, &SBuildMenu::OpenPage, Tab), TEXT("Menu.Page.") + Tab, Ui::Heading);
	};
	const auto OnlyIn = [this](const FString& Tab) { return TAttribute<EVisibility>::CreateLambda([this, Tab] { return Page == Tab ? EVisibility::Visible : EVisibility::Collapsed; }); };

	const TSharedRef<SWidget> AddCategory = Pieces::Button(INVTEXT("Add category"), Ui::Button(), "Menu.AddShelf", [this]
	{
		ClearSearch();
		Sort(FString(), [](FJsonObject& Request) { Request.SetBoolField(TEXT("add"), true); });
	});
	AddCategory->SetVisibility(TAttribute<EVisibility>::CreateLambda([this] { return bEditing ? EVisibility::Visible : EVisibility::Collapsed; }));
	const TSharedRef<SWidget> Edit = Pieces::Button(TAttribute<FText>::CreateLambda([this] { return bEditing ? INVTEXT("Done") : INVTEXT("Edit categories"); }), Ui::Button(), "Menu.Edit", [this]
	{
		bEditing = !bEditing;
		bStale = true;
	});
	Edit->SetVisibility(TAttribute<EVisibility>::CreateLambda([this] { return Saved.Worlds.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; }));
	const TSharedRef<SWidget> Worlds = SNew(SVerticalBox)
		+ SVerticalBox::Slot().FillHeight(1) [ SAssignNew(WorldRail, SScrollBox).ScrollBarStyle(&Ui::ScrollBar()).ScrollBarThickness(FVector2f(6, 6)).ScrollBarPadding(0) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0) [ AddCategory ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0) [ Edit ];

	const TSharedRef<SWidget> Header = SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 4, 0) [ PageTab(FPlayKeys::Shown(EKeys::Q, INVTEXT("Build menu ({0})")), TEXT("build")) ]
		+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 4, 0) [ PageTab(FPlayKeys::Shown(EKeys::X, INVTEXT("Customizer ({0})")), TEXT("customize")) ]
		+ SHorizontalBox::Slot().AutoWidth() [ PageTab(INVTEXT("Blueprints"), TEXT("blueprints")) ]
		+ SHorizontalBox::Slot().FillWidth(1).HAlign(HAlign_Right).VAlign(VAlign_Center).Padding(16, 0)
		[
			Ui::Label(TAttribute<FText>::CreateLambda([this, Pad = PadActions::Say(INVTEXT("{Cancel} closes the menu"))] { return Screens->PlayKeys->IsPad() ? Pad.Get() : INVTEXT("Right click or Esc closes the menu"); }), Ui::Small, Ui::Muted)
		]
		+ SHorizontalBox::Slot().AutoWidth()
		[
			SNew(SBox).WidthOverride(360)
			[
				SNew(SOverlay)
				+ SOverlay::Slot()
				[
					SAssignNew(Search, SEditableTextBox).Tag("Menu.Search").Style(&Ui::Field()).Padding(FMargin(10, 7, 36, 7))
					.HintText(FPlayKeys::Shown(EKeys::SpaceBar, INVTEXT("Search ({0})")))
					.OnTextChanged_Lambda([this](const FText& Words)
					{
						if (Words.ToString().Equals(Query, ESearchCase::CaseSensitive)) return;
						Query = Words.ToString();
						Refresh();
					})
					.OnKeyCharHandler_Lambda([this](const FGeometry&, const FCharacterEvent& Event)
					{
						// Ctrl with a letter comes as a character too.
						const bool bControl = Event.GetCharacter() < TEXT(' ') && Event.GetCharacter() != TEXT('\b');
						return bEatCharacters || bControl ? FReply::Handled() : FReply::Unhandled();
					})
				]
				+ SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Center).Padding(0, 0, 4, 0)
				[
					SNew(SButton).Tag("Menu.Clear").ButtonStyle(&Ui::FlatButton()).ContentPadding(FMargin(8, 4)).IsFocusable(false)
					.Visibility_Lambda([this] { return Query.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; })
					.OnClicked_Lambda([this] { ClearSearch(); return FReply::Handled(); })
					[ Ui::Label(INVTEXT("\u00D7"), Ui::Heading, Ui::Muted) ]
				]
			]
		];

	const TSharedRef<SWidget> Middle = SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Panel).Padding(16)
		[
			SNew(SVerticalBox)
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 16) [ Header ]
			+ SVerticalBox::Slot().FillHeight(1)
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 16, 0)
				[
					SNew(SBox).WidthOverride(RailWidth)
					[
						SNew(SOverlay)
						+ SOverlay::Slot() [ SAssignNew(Rail, SVerticalBox).Visibility(OnlyIn(TEXT("build"))) ]
						+ SOverlay::Slot() [ SNew(SBox).Visibility(OnlyIn(TEXT("blueprints"))) [ Worlds ] ]
						+ SOverlay::Slot()
						[
							SNew(SBox).Visibility(OnlyIn(TEXT("customize")))
							[ MenuWords(INVTEXT("Choose what to put on parts, then click the parts in the room.\n\nRight click one to use it for new parts or the hotbar."), RailWidth) ]
						]
					]
				]
				+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 16, 0) [ SAssignNew(List, SBox).WidthOverride(ListWidth) ]
				+ SHorizontalBox::Slot().AutoWidth() [ SAssignNew(Detail, SBox).WidthOverride(DetailWidth).Tag("Menu.Detail") ]
			]
		];

	ChildSlot
	[
		SNew(SOverlay)
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Fill).Padding(24, RoomForMessage, 24, RoomForHotbar) [ Middle ]
		+ SOverlay::Slot() [ SAssignNew(Icons, SIconPicker, *Screens).Screen(TEXT("Menu")) ]
		+ SOverlay::Slot()
		[
			SNew(SBox).Visibility_Lambda([this] { return Changing.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; })
			[
				Pieces::Question(TAttribute<FText>::CreateLambda([this] { return FText::FromString(FPaths::GetBaseFilename(Changing)); }), {
					Pieces::Button(INVTEXT("Remove blueprint"), Ui::Button(), "Menu.RemoveBlueprint", [this] { Swap(Changing, Deleting); }),
					Pieces::Button(INVTEXT("Back"), Ui::MainButton(), "Menu.KeepBlueprint", [this] { StopChanging(); })})
			]
		]
		+ SOverlay::Slot() [ Pieces::SureToDelete(*Screens, Deleting, TEXT("Menu.Sure")) ]
	];
	TakeCatalog();
	ShowDetail();
}

FReply SBuildMenu::OnFocusReceived(const FGeometry& Geometry, const FFocusEvent& Event)
{
	// Only the root gives the keyboard with this cause, and only when the menu opens.
	if (Event.GetCause() == EFocusCause::SetDirectly) Open();
	// The field that lost it has handed over its words by now.
	bForgetName = false;
	return FReply::Handled();
}

bool SBuildMenu::CustomPrepass(float LayoutScaleMultiplier)
{
	// Not under a button that is being pressed, a blueprint that is being dragged, or a name that is being typed.
	const FSlateApplication& Slate = FSlateApplication::Get();
	if (!Icons->IsAsking() && Icons->Field()->HasKeyboardFocus()) FocusSoon(AsShared());
	if (bStale && !Slate.HasAnyMouseCaptor() && !Slate.IsDragDropping() && !IsNaming()) ListWorlds();
	const FString& Tab = Screens->State().Tab;
	if (!Tab.IsEmpty() && Tab != Page) Open();
	return true;
}

FReply SBuildMenu::OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
	const FKey Key = Event.GetKey();
	const bool bTyping = Search->HasKeyboardFocus(), bNaming = IsNaming();
	// The key that opened the menu may still be down.
	if (Event.IsRepeat()) return bTyping || bNaming ? FReply::Unhandled() : FReply::Handled();

	const FReply Done = FReply::Handled(), ToMenu = FReply::Handled().SetUserFocus(AsShared(), EFocusCause::Navigation);
	if (Icons->IsAsking())
	{
		if (Key != EKeys::Escape) return FReply::Unhandled();
		Icons->Escape();
		return Icons->IsAsking() ? Done : ToMenu;
	}
	if (bNaming)
	{
		bForgetName = Key == EKeys::Escape;
		return bForgetName || Key == EKeys::Enter ? ToMenu : FReply::Unhandled();
	}
	bEatCharacters = true;
	if (IsChanging())
	{
		// Enter keeps the blueprint too.
		if (Key == EKeys::Escape || Key == EKeys::Enter) StopChanging();
		return Done;
	}
	const bool bPlain = !Event.IsControlDown() && !Event.IsAltDown();
	if (Key == EKeys::Escape)
	{
		if (Query.IsEmpty()) Screens->Hands().Cancel();
		else ClearSearch();
		return ToMenu;
	}
	if (Key == EKeys::Enter && bPlain)
	{
		if (!FirstPath.IsEmpty()) TakeBlueprint(FirstPath);
		else if (!First.IsEmpty()) Take(First);
		// Without a match the search stays, to be changed.
		return Query.IsEmpty() || !First.IsEmpty() || !FirstPath.IsEmpty() ? ToMenu : Done;
	}
	// What flies in the room is Ctrl+F at first, which finds things in many programs.
	if ((Key == EKeys::SpaceBar && bPlain && !bTyping) || Key == Shortcuts::Fly)
		return FReply::Handled().SetUserFocus(Search.ToSharedRef(), EFocusCause::Navigation);
	// AltGr types characters, and comes as Ctrl with Alt.
	if (const int32 Slot = FDesignerScreens::SlotOf(Key); Slot != INDEX_NONE && !Event.IsControlDown() && (Event.IsAltDown() || !bTyping))
	{
		if (!ToPlace().IsEmpty()) Screens->Hands().Assign(Slot, ToPlace());
		return Done;
	}
	// Asking for the page that is open closes it.
	if (bPlain && !bTyping && (Key == EKeys::Q || Key == EKeys::X))
	{
		Screens->Hands().OpenMenu(Key == EKeys::Q ? TEXT("build") : TEXT("customize"));
		return Done;
	}
	bEatCharacters = false;
	return FReply::Unhandled();
}

FReply SBuildMenu::OnKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
	// Tab and the arrow keys would take the keyboard to another widget.
	return FSlateApplication::Get().GetNavigationDirectionFromKey(Event) == EUINavigation::Invalid ? FReply::Unhandled() : FReply::Handled();
}

FReply SBuildMenu::OnKeyUp(const FGeometry& Geometry, const FKeyEvent& Event)
{
	bEatCharacters = false;
	return FReply::Unhandled();
}

FReply SBuildMenu::OnPreviewMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event)
{
	// A name that is being typed is handed over before the click does anything, because buttons leave the keyboard where it is.
	if (IsNaming() && !Icons->IsAsking() && !FSlateApplication::Get().GetKeyboardFocusedWidget()->GetTickSpaceGeometry().IsUnderLocation(Event.GetScreenSpacePosition()))
		FSlateApplication::Get().SetKeyboardFocus(AsShared(), EFocusCause::Mouse);
	if (Event.GetEffectingButton() != EKeys::RightMouseButton) return FReply::Unhandled();
	if (Icons->IsAsking()) Icons->Close();
	else if (IsChanging()) StopChanging();
	else if (IsCustomizer() && !Over.IsEmpty())
	{
		bKept = !bKept || Shown.Id != Over.Id;
		Shown = Over;
		ShowDetail();
	}
	else Screens->Hands().Cancel();
	return FReply::Handled().SetUserFocus(AsShared(), EFocusCause::Mouse);
}

FReply SBuildMenu::OnMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event)
{
	return FReply::Handled().SetUserFocus(AsShared(), EFocusCause::Mouse);
}

FReply SBuildMenu::OnMouseButtonDoubleClick(const FGeometry& Geometry, const FPointerEvent& Event)
{
	return OnMouseButtonDown(Geometry, Event);
}

FReply SBuildMenu::OnMouseWheel(const FGeometry& Geometry, const FPointerEvent& Event)
{
	return FReply::Handled();
}

void SBuildMenu::Open()
{
	const FString& Tab = Screens->State().Tab;
	if (Page != Tab || bKept)
	{
		Page = Tab;
		Shown = {};
		bKept = false;
		ShowDetail();
	}
	Icons->Close();
	StopChanging();
	bStale |= bEditing;
	bEditing = false;
	if (IsCustomizer()) Screens->AskAbout();
	if (IsBlueprints()) Screens->AskWorlds();
	ClearSearch();
}

void SBuildMenu::StopChanging()
{
	Changing.Empty();
	Deleting.Empty();
}

void SBuildMenu::TakeCatalog()
{
	Views.Empty();
	Rail->ClearChildren();
	const TArray<FScreenCategory>& All = Screens->Catalog.Categories;
	if (!All.IsEmpty() && !All.ContainsByPredicate([this](const FScreenCategory& Shelf) { return Shelf.Name == Category; })) Category = All[0].Name;
	for (const FScreenCategory& Shelf : All)
		Rail->AddSlot().AutoHeight().Padding(0, 0, 0, 4)
		[
			MenuChoice(Shelf.Name, [this, Name = Shelf.Name] { return Query.IsEmpty() && Category == Name; }, FOnClicked::CreateSP(this, &SBuildMenu::ChooseCategory, Shelf.Name), TEXT("Menu.Category.") + Shelf.Name)
		];
	Refresh();
}

void SBuildMenu::TakeAbout()
{
	TArray<FString> Ids;
	for (const FScreenPaint& Swatch : Screens->About.Swatches) Ids.Add(Swatch.Id);
	if (Ids == SwatchIds) return;
	SwatchIds = MoveTemp(Ids);
	Views.Remove(TEXT("customize"));
	if (IsCustomizer()) Refresh();
}

void SBuildMenu::TakeWorlds()
{
	FScreenWorlds Next = Screens->Worlds;
	Next.Worlds.RemoveAll([](const FScreenWorld& Each) { return Each.Blueprints.IsEmpty(); });
	const auto IsOpen = [&Next, Folder = FPaths::GetPath(Screens->GetPawn().SavePath)](const FScreenWorld& Each) { return FPaths::IsSamePath(Next.Folder / Each.Name, Folder); };
	Next.Worlds.StableSort([&IsOpen](const FScreenWorld& A, const FScreenWorld& B) { return IsOpen(A) && !IsOpen(B); });
	if (!Next.Added.IsEmpty()) ToName = Next.Added;
	Next.Added.Empty();
	// The lists keep their scroll position while nothing has changed.
	if (FScreenWorlds::StaticStruct()->CompareScriptStruct(&Next, &Saved, PPF_None)) return;
	Saved = MoveTemp(Next);
	bStale = true;
}

void SBuildMenu::ListWorlds()
{
	bStale = false;
	const FString Before = World + ShelfId;
	const float Offset = BlueprintList ? BlueprintList->GetScrollOffset() : 0;
	for (auto Each = Views.CreateIterator(); Each; ++Each)
		if (Each.Key().StartsWith(TEXT("World."))) Each.RemoveCurrent();

	if (!ItsWorld()) GoToWorld(Saved.Worlds.IsEmpty() ? FString() : Saved.Worlds[0].Name);
	if (const FScreenWorld* Its = ItsWorld())
	{
		const auto Has = [Its](const FString& Id) { return Its->Categories.ContainsByPredicate([&Id](const FScreenShelf& Each) { return Each.Id == Id; }); };
		if (Has(ToName)) ShelfId = ToName;
		else if (!ShelfId.IsEmpty() && !Has(ShelfId)) ShelfId = Its->Categories.IsEmpty() ? FString() : Its->Categories[0].Id;
	}

	WorldRail->ClearChildren();
	for (const FScreenWorld& Each : Saved.Worlds)
	{
		WorldRail->AddSlot().Padding(0, 0, 0, 4)
		[
			MenuChoice(Each.Name, [this, Name = Each.Name] { return Query.IsEmpty() && World == Name; }, FOnClicked::CreateSP(this, &SBuildMenu::ChooseWorld, Each.Name), TEXT("Menu.World.") + Each.Name)
		];
		if (Each.Categories.IsEmpty()) continue;
		for (const FScreenShelf& Its : Each.Categories) WorldRail->AddSlot() [ ShelfRow(Each.Name, Its) ];
		WorldRail->AddSlot() [ ShelfRow(Each.Name, {}) ];
	}
	if (IsBlueprints())
	{
		Refresh();
		if (BlueprintList && Before == World + ShelfId) BlueprintList->SetScrollOffset(Offset);
	}
	ToName.Empty();
}

void SBuildMenu::Sort(const FString& Id, TFunctionRef<void(FJsonObject&)> Fill)
{
	Screens->GetPawn().Ask(TEXT("sort"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("world"), World);
		if (!Id.IsEmpty()) Request.SetStringField(TEXT("id"), Id);
		Fill(Request);
	});
}

FString SBuildMenu::NameOf(const FString& Id) const
{
	for (const FScreenWorld& Each : Saved.Worlds)
		for (const FScreenShelf& Its : Each.Categories)
		{
			if (Its.Id == Id) return Its.Name;
			for (const FScreenSubcategory& Part : Its.Subcategories)
				if (Part.Id == Id) return Part.Name;
		}
	return FString();
}

void SBuildMenu::ChooseIcon(const FScreenShelf& Its)
{
	Icons->Ask(Its.IconId, FString(), [this, Id = Its.Id](const FScreenIcon& Icon)
	{
		Sort(Id, [&Icon](FJsonObject& Request) { Request.SetNumberField(TEXT("iconId"), Icon.Id); });
	});
	FocusSoon(Icons->Field());
}

bool SBuildMenu::IsNaming() const
{
	const TSharedPtr<SWidget> Focused = FSlateApplication::Get().GetKeyboardFocusedWidget();
	return Focused && Focused->GetType() == "SEditableText" && !Search->HasKeyboardFocus();
}

void SBuildMenu::FocusSoon(const TSharedPtr<SWidget>& Widget)
{
	// A widget that was made in this frame can't have the keyboard yet.
	RegisterActiveTimer(0, FWidgetActiveTimerDelegate::CreateLambda([Weak = TWeakPtr<SWidget>(Widget)](double, float)
	{
		if (const TSharedPtr<SWidget> To = Weak.Pin()) FSlateApplication::Get().SetKeyboardFocus(To, EFocusCause::Navigation);
		return EActiveTimerReturnType::Stop;
	}));
}

void SBuildMenu::ClearSearch()
{
	Query.Empty();
	Search->SetText(FText::GetEmpty());
	Refresh();
}

void SBuildMenu::Refresh()
{
	First = {};
	FirstPath.Empty();
	const TSharedRef<SWidget> Next = Query.TrimStartAndEnd().IsEmpty() ? View() : Results();
	if (Next->GetParentWidget() == List) return;
	// A tile that goes away doesn't say that the mouse left it.
	Over = {};
	List->SetContent(Next);
}

TSharedRef<SWidget> SBuildMenu::View()
{
	const FString Key = IsCustomizer() ? Page : IsBlueprints() ? TEXT("World.") + World + TEXT(".") + ShelfId : Category;
	if (const TSharedRef<SWidget>* Made = Views.Find(Key)) return *Made;
	if (IsCustomizer()) return Views.Add(Key, Paints());
	if (IsBlueprints() && Saved.Worlds.IsEmpty()) return MenuWords(Saved.Folder.IsEmpty() ? INVTEXT("Looking for your blueprints...") : INVTEXT("There are no saved blueprints yet."), ListWidth);
	if (IsBlueprints())
	{
		const FScreenWorld* Its = ItsWorld();
		// The world is gone, and the next frame chooses another.
		return Its ? Views.Add(Key, Blueprints(*Its)) : SNullWidget::NullWidget;
	}
	const FScreenCategory* Shelf = Screens->Catalog.Categories.FindByPredicate([this](const FScreenCategory& One) { return One.Name == Category; });
	if (!Shelf) return MenuWords(INVTEXT("The parts are still loading."), ListWidth);
	return Views.Add(Key, PartsOf(*Shelf));
}

FReply SBuildMenu::OpenPage(FString Tab)
{
	if (Tab != Page) Screens->Hands().OpenMenu(Tab);
	return FReply::Handled();
}

FReply SBuildMenu::ChooseCategory(FString Name)
{
	Category = Name;
	ClearSearch();
	return FReply::Handled();
}

FReply SBuildMenu::ChooseWorld(FString Name)
{
	GoToWorld(Name);
	ClearSearch();
	return FReply::Handled();
}

void SBuildMenu::GoToWorld(const FString& Name)
{
	World = Name;
	const FScreenWorld* Its = ItsWorld();
	ShelfId = Its && !Its->Categories.IsEmpty() ? Its->Categories[0].Id : FString();
}

const FScreenWorld* SBuildMenu::ItsWorld() const
{
	return Saved.Worlds.FindByPredicate([this](const FScreenWorld& Each) { return Each.Name == World; });
}

FReply SBuildMenu::ChooseMaterial(FScreenGroup Group, FString Material, TWeakPtr<SBox> Tiles)
{
	Chosen.Add(Group.Name, Material);
	Over = {};
	if (const TSharedPtr<SBox> Box = Tiles.Pin()) Box->SetContent(PartsOf(Group));
	return FReply::Handled();
}

FReply SBuildMenu::Take(FHandItem Item)
{
	Screens->Hands().Choose(Item);
	return FReply::Handled();
}

FReply SBuildMenu::TakeBlueprint(FString Path)
{
	Screens->GetPawn().GetTools().HoldBlueprint(Path);
	Screens->Hands().Cancel();
	return FReply::Handled();
}

void SBuildMenu::Hover(FHandItem Item)
{
	Over = Item;
	if (bKept || Shown.Id == Item.Id) return;
	Shown = Item;
	ShowDetail();
}

void SBuildMenu::Unhover(FHandItem Item)
{
	// The next tile may have said so first.
	if (Over.Id == Item.Id) Over = {};
}

int32 SBuildMenu::SlotWith(const FHandItem& Item) const
{
	return Screens->State().Slots.IndexOfByPredicate([&Item](const FHandItem& Held) { return Held.Id == Item.Id; });
}

TSharedRef<SWidget> SBuildMenu::PartsOf(const FScreenCategory& Shelf)
{
	const TSharedRef<SScrollBox> Groups = MakeMenuList();
	TArray<TPair<FScreenGroup, TWeakPtr<SBox>>> InMaterials;
	for (const FScreenGroup& Group : Shelf.Groups)
	{
		if (!Group.Materials.IsEmpty() && !Group.Materials.Contains(Chosen.FindRef(Group.Name))) Chosen.Add(Group.Name, Group.Materials[0]);
		const TSharedRef<SBox> Tiles = SNew(SBox) [ PartsOf(Group) ];
		const TSharedRef<SHorizontalBox> Materials = SNew(SHorizontalBox);
		for (const FString& Material : Group.Materials)
			Materials->AddSlot().AutoWidth().Padding(0, 0, 4, 0)
			[
				MenuChoice(ShortMaterial(Material), [this, Name = Group.Name, Material] { return Chosen.FindRef(Name) == Material; },
					FOnClicked::CreateSP(this, &SBuildMenu::ChooseMaterial, Group, Material, Tiles.ToWeakPtr()),
					FString::Printf(TEXT("Menu.Material.%s.%s"), *Group.Name, *Material), Ui::Small)
			];
		AddMenuGroup(Groups, Group.Name, Materials, Tiles);
		if (!Group.Materials.IsEmpty()) InMaterials.Emplace(Group, Tiles.ToWeakPtr());
	}
	if (InMaterials.Num() < 2) return Groups;

	const TSharedRef<SHorizontalBox> ForAll = SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 16, 0) [ Ui::Label(INVTEXT("All of these in"), Ui::Body, Ui::Muted) ];
	for (const FString& Material : InMaterials[0].Key.Materials)
	{
		const auto IsOn = [this, InMaterials, Material] { return !InMaterials.ContainsByPredicate([&](const auto& Each) { return Chosen.FindRef(Each.Key.Name) != Material; }); };
		const auto Choose = [this, InMaterials, Material]
		{
			for (const auto& [Group, Tiles] : InMaterials)
				if (Group.Materials.Contains(Material)) ChooseMaterial(Group, Material, Tiles);
			return FReply::Handled();
		};
		ForAll->AddSlot().AutoWidth().Padding(0, 0, 4, 0) [ MenuChoice(ShortMaterial(Material), IsOn, FOnClicked::CreateLambda(Choose), TEXT("Menu.All.") + Material) ];
	}
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 16) [ ForAll ]
		+ SVerticalBox::Slot().FillHeight(1) [ Groups ];
}

TSharedRef<SWidget> SBuildMenu::PartsOf(const FScreenGroup& Group)
{
	const FString Material = Chosen.FindRef(Group.Name);
	TArray<FHandItem> Items;
	for (const FString& Type : Group.Parts)
		if (const FScreenPart* Part = Screens->Catalog.Parts.Find(Type); Part && (Group.Materials.IsEmpty() || Part->Material.IsEmpty() || Part->Material == Material)) Items.Add({Type, false});
	if (Items.IsEmpty()) return MenuWords(FText::Format(INVTEXT("This group has no parts in {0}."), FText::FromString(ShortMaterial(Material))), ListWidth);
	return Grid(Items);
}

TSharedRef<SWidget> SBuildMenu::Paints()
{
	TArray<FHandItem> Swatches, Finishes;
	for (const FScreenPaint& Swatch : Screens->About.Swatches) (IsMenuFinish(Swatch.Id) ? Finishes : Swatches).Add({Swatch.Id, true});
	const auto Tiles = [this](const TArray<FHandItem>& Items) { return Items.IsEmpty() ? MenuWords(INVTEXT("Still loading."), ListWidth) : Grid(Items); };

	const TSharedRef<SScrollBox> Groups = MakeMenuList();
	AddMenuGroup(Groups, TEXT("Swatches"), Ui::Label(INVTEXT("In the colors of a new world. Blueprints don't hold the colors."), Ui::Small, Ui::Muted), Tiles(Swatches));
	AddMenuGroup(Groups, TEXT("Metal finishes"), SNullWidget::NullWidget, Tiles(Finishes));
	for (const TCHAR* Kind : {TEXT("Foundation"), TEXT("Wall"), TEXT("Roof")})
	{
		TArray<FHandItem> Materials;
		for (const FScreenPaint& Material : Screens->Catalog.Materials)
			if (Material.Name.EndsWith(Kind)) Materials.Add({Material.Id, true});
		AddMenuGroup(Groups, FString::Printf(TEXT("%s materials"), Kind), SNullWidget::NullWidget, Tiles(Materials));
	}
	return Groups;
}

static TSharedRef<SWidget> MoreFound(int32 More)
{
	return MenuWords(FText::Format(INVTEXT("There are {0} more. Type more to find them."), More), ListWidth);
}

TSharedRef<SWidget> SBuildMenu::Results()
{
	const FString Start = Query.TrimStartAndEnd();
	if (IsBlueprints()) return Blueprints(Start);
	TArray<FHandItem> Found = Screens->Search(Start, IsCustomizer());
	if (Found.IsEmpty())
		return MenuWords(FText::Format(IsCustomizer() ? INVTEXT("No swatch or material has \"{0}\" in its name.") : INVTEXT("No part has \"{0}\" in its name."), FText::FromString(Start)), ListWidth);

	First = Found[0];
	if (!bKept)
	{
		Shown = First;
		ShowDetail();
	}
	const int32 More = Found.Num() - MostResults;
	if (More > 0) Found.SetNum(MostResults);
	const TSharedRef<SScrollBox> Matches = MakeMenuList();
	AddMenuGroup(Matches, TEXT("Search"), Ui::Label(INVTEXT("Enter takes the first one."), Ui::Small, Ui::Muted), Grid(Found, true));
	if (More > 0) Matches->AddSlot() [ MoreFound(More) ];
	return Matches;
}

TSharedRef<SWidget> SBuildMenu::Blueprints(const FString& Words)
{
	const TSharedRef<SScrollBox> Groups = MakeMenuList();
	int32 Found = 0;
	for (const FScreenWorld& Each : Saved.Worlds)
	{
		const TSharedRef<SUniformGridPanel> Tiles = SNew(SUniformGridPanel);
		const bool bFirst = Found == 0;
		int32 Count = 0;
		for (const FScreenBlueprint& Blueprint : Each.Blueprints)
		{
			if (!Pieces::Matches(Blueprint.Name, Words)) continue;
			if (++Found == 1)
			{
				FirstPath = Blueprint.Path;
				ShowBlueprint(Blueprint);
			}
			if (Found > MostResults) continue;
			Tiles->AddSlot(Count % TilesPerRow, Count / TilesPerRow) [ SNew(SBox).Padding(0, 0, TileGap, TileGap) [ Tile(Blueprint, Each.Name) ] ];
			++Count;
		}
		if (Count == 0) continue;
		AddMenuGroup(Groups, Each.Name, bFirst ? Ui::Label(INVTEXT("Enter takes the first one."), Ui::Small, Ui::Muted) : SNullWidget::NullWidget, SNew(SBox).HAlign(HAlign_Left) [ Tiles ]);
	}
	if (Found == 0) return MenuWords(FText::Format(INVTEXT("No blueprint has \"{0}\" in its name."), FText::FromString(Words)), ListWidth);
	if (Found > MostResults) Groups->AddSlot() [ MoreFound(Found - MostResults) ];
	return Groups;
}

TSharedRef<SWidget> SBuildMenu::Blueprints(const FScreenWorld& Its)
{
	const TSharedRef<SScrollBox> Groups = MakeMenuList();
	BlueprintList = Groups;
	const auto AddGroup = [&](const FString& Id, const FString& Called, const TSharedRef<SWidget>& Name, const TSharedRef<SWidget>& Beside, const TCHAR* Nothing)
	{
		const TSharedRef<SUniformGridPanel> Tiles = SNew(SUniformGridPanel);
		int32 Count = 0;
		for (const FScreenBlueprint& Blueprint : Its.Blueprints)
		{
			if (Blueprint.Subcategory != Id) continue;
			Tiles->AddSlot(Count % TilesPerRow, Count / TilesPerRow) [ SNew(SBox).Padding(0, 0, TileGap, TileGap) [ Tile(Blueprint, Its.Name) ] ];
			++Count;
		}
		const TSharedRef<SWidget> Inside = Count > 0 ? TSharedRef<SWidget>(SNew(SBox).HAlign(HAlign_Left) [ Tiles ]) : MenuWords(FText::FromString(Nothing), ListWidth - 24);
		// Room for the edge that shows where a blueprint would go.
		Groups->AddSlot().Padding(0, 0, 0, 16)
		[
			DropOn(Its.Name, Id, SNew(SBox).Tag(FName(Called)).Padding(bEditing ? FMargin(4, 4, 0, 4) : FMargin(0)) [ MenuGroup(Name, Beside, Inside) ])
		];
	};

	if (Saved.GameRuns)
		Groups->AddSlot().Padding(4, 0, 0, 12) [ SNew(SBox).Tag("Menu.GameRuns") [ MenuWords(INVTEXT("New categories from the game appear after you close it."), ListWidth - 24) ] ];
	const FScreenShelf* Here = Its.Categories.FindByPredicate([this](const FScreenShelf& Each) { return Each.Id == ShelfId; });
	if (!Here)
	{
		const bool bNone = Its.Categories.IsEmpty();
		const FText Help = bNone ? INVTEXT("Add a category on the left, then drag blueprints to it.") : INVTEXT("Drag blueprints to a category on the left.");
		AddGroup(FString(), TEXT("Menu.Group"), MenuHeading(bNone ? Its.Name : TEXT("Not sorted")), bEditing ? TSharedRef<SWidget>(Ui::Label(Help, Ui::Small, Ui::Muted)) : SNullWidget::NullWidget, TEXT("Every blueprint is in a category."));
		return Groups;
	}

	if (bEditing) Groups->AddSlot().Padding(4, 0, 0, 16) [ EditLine(*Here) ];
	for (const FScreenSubcategory& Part : Here->Subcategories)
	{
		const TSharedRef<SWidget> Remove = Pieces::Button(INVTEXT("Remove"), Ui::Button(), FName(TEXT("Menu.RemoveGroup.") + Part.Name), [this, Id = Part.Id]
		{
			Sort(Id, [](FJsonObject& Request) { Request.SetBoolField(TEXT("remove"), true); });
		});
		AddGroup(Part.Id, TEXT("Menu.Group.") + Part.Name, bEditing ? NameField(Part.Id, TEXT("Menu.GroupName.") + Part.Name) : MenuHeading(Part.Name), bEditing ? Remove : SNullWidget::NullWidget,
			bEditing ? TEXT("Nothing here yet. Drag a blueprint here.") : TEXT("Nothing here yet."));
	}
	if (Here->Subcategories.IsEmpty())
		Groups->AddSlot().Padding(0, 0, 0, 16)
		[
			SNew(SBox).Tag("Menu.Empty").Padding(4, 8)
			[
				MenuWords(bEditing ? INVTEXT("This category is empty. Add a subcategory, or drag blueprints from \"Not sorted\" to its name on the left.")
					: INVTEXT("This category is empty. Click \"Edit categories\" to put blueprints in it."), ListWidth - 24)
			]
		];
	if (bEditing)
		Groups->AddSlot().HAlign(HAlign_Left).Padding(4, 0, 0, 0)
		[
			Pieces::Button(INVTEXT("Add subcategory"), Ui::Button(), "Menu.AddGroup", [this, Id = Here->Id]
			{
				Sort(Id, [](FJsonObject& Request) { Request.SetBoolField(TEXT("add"), true); });
			})
		];
	return Groups;
}

TSharedRef<SWidget> SBuildMenu::EditLine(const FScreenShelf& Its)
{
	return SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 8, 0)
		[
			SNew(SButton).Tag("Menu.ShelfIcon").ButtonStyle(&Ui::Button()).IsFocusable(false).ContentPadding(0).NormalPaddingOverride(FMargin(8, 4)).PressedPaddingOverride(FMargin(8, 4)).HAlign(HAlign_Center).VAlign(VAlign_Center)
			.OnClicked_Lambda([this, Its] { ChooseIcon(Its); return FReply::Handled(); })
			[
				Its.Icon.IsEmpty() ? Ui::Label(INVTEXT("Choose an icon")) : TSharedRef<SWidget>(SNew(SBox).WidthOverride(28).HeightOverride(28) [ SNew(SImage).Image(Screens->Pictures->Texture(Its.Icon)) ])
			]
		]
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 16, 0) [ NameField(Its.Id, TEXT("Menu.ShelfName")) ]
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
		[
			Pieces::Button(INVTEXT("Remove category"), Ui::Button(), "Menu.RemoveShelf", [this, Id = Its.Id]
			{
				Sort(Id, [](FJsonObject& Request) { Request.SetBoolField(TEXT("remove"), true); });
			})
		];
}

TSharedRef<SWidget> SBuildMenu::NameField(const FString& Id, const FString& Called)
{
	const TSharedRef<SEditableTextBox> Field = SNew(SEditableTextBox).Tag(FName(Called)).Style(&Ui::Field()).SelectAllTextWhenFocused(true).ClearKeyboardFocusOnCommit(false)
		.Text_Lambda([this, Id] { return FText::FromString(NameOf(Id)); })
		.OnTextCommitted_Lambda([this, Id](const FText& Typed, ETextCommit::Type)
		{
			// Comparing strings with == would take a change of only capitals for no change.
			if (bForgetName || Typed.ToString().Equals(NameOf(Id))) return;
			Sort(Id, [&Typed](FJsonObject& Request) { Request.SetStringField(TEXT("name"), Typed.ToString()); });
		});
	if (Id == ToName && (HasKeyboardFocus() || Search->HasKeyboardFocus())) FocusSoon(Field);
	return SNew(SBox).WidthOverride(360) [ Field ];
}

TSharedRef<SWidget> SBuildMenu::ShelfRow(const FString& In, const FScreenShelf& Its)
{
	const auto IsOn = [this, Id = Its.Id] { return Query.IsEmpty() && ShelfId == Id; };
	const TSharedRef<SHorizontalBox> Row = SNew(SHorizontalBox);
	if (!Its.Icon.IsEmpty())
		Row->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 8, 0) [ SNew(SBox).WidthOverride(20).HeightOverride(20) [ SNew(SImage).Image(Screens->Pictures->Texture(Its.Icon)) ] ];
	Row->AddSlot().FillWidth(1).VAlign(VAlign_Center)
	[
		SNew(STextBlock).Text(FText::FromString(Its.Id.IsEmpty() ? FString(TEXT("Not sorted")) : Its.Name)).Font(Ui::Font()).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
		.ColorAndOpacity_Lambda([IsOn] { return IsOn() ? Ui::Accent : Ui::Text; })
	];
	return SNew(SBox).Padding(12, 0, 0, 4).Visibility_Lambda([this, In] { return World == In ? EVisibility::Visible : EVisibility::Collapsed; })
	[
		DropOn(In, Its.Id, SNew(SButton).Tag(FName(Its.Id.IsEmpty() ? TEXT("Menu.Unsorted") : TEXT("Menu.Shelf.") + Its.Name)).ButtonStyle(&Ui::FlatButton()).ContentPadding(0).IsFocusable(false)
			.OnClicked_Lambda([this, Id = Its.Id]
			{
				ShelfId = Id;
				ClearSearch();
				return FReply::Handled();
			})
			[
				SNew(SBorder).BorderImage(Ui::Box()).Padding(FMargin(12, 6)).BorderBackgroundColor_Lambda([IsOn] { return IsOn() ? Ui::Line : FLinearColor::Transparent; }) [ Row ]
			])
	];
}

TSharedRef<SWidget> SBuildMenu::DropOn(const FString& In, const FString& Id, const TSharedRef<SWidget>& Content)
{
	return SNew(SBlueprintDrop).World(In).OnTake([this, Id](const FString& Name)
	{
		Sort(Id, [&Name](FJsonObject& Request) { Request.SetStringField(TEXT("blueprint"), Name); });
	})
	[ Content ];
}

TSharedRef<SWidget> SBuildMenu::Tile(const FScreenBlueprint& Blueprint, const FString& In)
{
	const FHandItem Item{Blueprint.Path, false, Blueprint.Name, Blueprint.Icon, Blueprint.Color};
	const TSharedRef<SOverlay> Both = SNew(SOverlay) + SOverlay::Slot()
	[
		SNew(SBlueprintTile).AllowDragDrop(bEditing)
		.OnSlateButtonDragDetected_Lambda([this, Item, In](const FGeometry&, const FPointerEvent& Event)
		{
			return FReply::Handled().BeginDragDrop(MakeShared<FBlueprintDrag>(In, Item.Name, Screens->Picture(Item, 48), FVector2D(Event.GetScreenSpacePosition())));
		})
		.Tag(FName(TEXT("Blueprint.") + Blueprint.Name)).ButtonStyle(&Ui::Button()).IsFocusable(false)
		.ContentPadding(0).NormalPaddingOverride(FMargin(4)).PressedPaddingOverride(FMargin(4))
		.OnClicked(this, &SBuildMenu::TakeBlueprint, Blueprint.Path).OnUnhovered(this, &SBuildMenu::Unhover, Item)
		.OnHovered_Lambda([this, Item, Blueprint]
		{
			Over = Item;
			ShowBlueprint(Blueprint);
		})
		[
			TileOf(Item, FText::FromString(Blueprint.Name))
		]
	];
	if (bEditing)
		Both->AddSlot().HAlign(HAlign_Left).VAlign(VAlign_Top)
		[
			SNew(SButton).Tag(FName(TEXT("Menu.Cogwheel.") + Blueprint.Name)).ButtonStyle(&Ui::Button()).IsFocusable(false)
			.ContentPadding(0).NormalPaddingOverride(FMargin(5)).PressedPaddingOverride(FMargin(5))
			.OnClicked_Lambda([this, Path = Blueprint.Path] { Changing = Path; return FReply::Handled(); })
			[ SNew(SBox).WidthOverride(16).HeightOverride(16) [ SNew(SImage).Image(FAppStyle::Get().GetBrush("Icons.Settings")).ColorAndOpacity(Ui::Text) ] ]
		];
	return SNew(SBox).WidthOverride(TileWidth).HeightOverride(TileHeight) [ Both ];
}

TSharedRef<SWidget> SBuildMenu::Grid(const TArray<FHandItem>& Items, bool bFullNames)
{
	const TSharedRef<SUniformGridPanel> Tiles = SNew(SUniformGridPanel);
	for (int32 I = 0; I < Items.Num(); ++I)
		Tiles->AddSlot(I % TilesPerRow, I / TilesPerRow) [ SNew(SBox).Padding(0, 0, TileGap, TileGap) [ Tile(Items[I], bFullNames) ] ];
	return SNew(SBox).HAlign(HAlign_Left) [ Tiles ];
}

TSharedRef<SWidget> SBuildMenu::Tile(const FHandItem& Item, bool bFullName)
{
	const FScreenPart* Part = Screens->Catalog.Parts.Find(Item.Id);
	// A size such as 8 m stays on one line.
	const FString Name = (Part && bFullName ? Part->FullName : Screens->NameOf(Item).ToString()).Replace(TEXT(" m)"), TEXT("\u00A0m)"), ESearchCase::CaseSensitive);
	return SNew(SBox).WidthOverride(TileWidth).HeightOverride(TileHeight)
	[
		SNew(SButton).Tag(MenuTagOf(Item)).ButtonStyle(&Ui::Button()).IsFocusable(false)
		.ContentPadding(0).NormalPaddingOverride(FMargin(4)).PressedPaddingOverride(FMargin(4))
		.OnClicked(this, &SBuildMenu::Take, Item).OnHovered(this, &SBuildMenu::Hover, Item).OnUnhovered(this, &SBuildMenu::Unhover, Item)
		[
			TileOf(Item, FText::FromString(Name))
		]
	];
}

/** The picture, the name, the key it has in the hotbar, and an edge while it is the one shown on the right. */
TSharedRef<SWidget> SBuildMenu::TileOf(const FHandItem& Item, const FText& Name)
{
	return SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SVerticalBox)
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, 4, 0, 8) [ Screens->Picture(Item, 84) ]
			+ SVerticalBox::Slot().FillHeight(1)
			[
				SNew(STextBlock).Text(Name).Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Text).Justification(ETextJustify::Center)
				.WrapTextAt(TileWidth - 12).OverflowPolicy(ETextOverflowPolicy::MultilineEllipsis).Clipping(EWidgetClipping::ClipToBounds)
			]
		]
		+ SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Top)
		[
			SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Panel).Padding(FMargin(6, 1))
			.Visibility_Lambda([this, Item] { return SlotWith(Item) == INDEX_NONE ? EVisibility::Collapsed : EVisibility::HitTestInvisible; })
			[ Ui::Label(TAttribute<FText>::CreateLambda([this, Item] { return FPlayKeys::Say(FDesignerScreens::NumberKeys()[SlotWith(Item)]); }), Ui::Small, Ui::Muted, true) ]
		]
		// Around the button, whose padding is 4.
		+ SOverlay::Slot().Padding(-4)
		[
			SNew(SImage).Image(Ui::Edge()).Visibility_Lambda([this, Item] { return Shown.Id == Item.Id ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
		];
}

/** Says where it is as soon as the hotbar has it. */
TSharedRef<SWidget> SBuildMenu::HotbarLine(const FHandItem& Item)
{
	return SNew(STextBlock).Font(Ui::Font()).WrapTextAt(DetailInside)
		.ColorAndOpacity_Lambda([this, Item] { return SlotWith(Item) == INDEX_NONE ? Ui::Muted : Ui::Accent; })
		.Text_Lambda([this, Item]
		{
			if (const int32 Slot = SlotWith(Item); Slot != INDEX_NONE) return FPlayKeys::Say(FDesignerScreens::NumberKeys()[Slot], INVTEXT("In the hotbar on key {0}."));
			if (Screens->PlayKeys->IsPad()) return PadActions::Say(INVTEXT("Press {Y} to put it in the hotbar.")).Get();
			if (!FPlayKeys::AreSlotsUsual()) return FPlayKeys::Modifier(EKeys::LeftAlt, INVTEXT("Press {0} and the key of a slot to put it in the hotbar."));
			return Search->HasKeyboardFocus() ? FPlayKeys::Modifier(EKeys::LeftAlt, INVTEXT("Press {0} and a number key to put it in the hotbar.")) : INVTEXT("Press a number key to put it in the hotbar.");
		});
}

void SBuildMenu::ShowBlueprint(const FScreenBlueprint& Blueprint)
{
	Shown = {Blueprint.Path, false, Blueprint.Name};
	const TSharedRef<SVerticalBox> Lines = SNew(SVerticalBox);
	// A long description ends at the panel's edge.
	Detail->SetContent(SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Raised).Padding(16).Clipping(EWidgetClipping::ClipToBounds) [ Lines ]);
	const auto Say = [&Lines](const FString& Words, const FLinearColor& Color, float Above, int32 Size = Ui::Body, bool bBold = false)
	{
		Lines->AddSlot().AutoHeight().Padding(0, Above, 0, 0) [ MenuWords(FText::FromString(Words), DetailInside, Color, Size, bBold) ];
	};
	if (Blueprint.Path.IsEmpty()) return Say(TEXT("Point at a blueprint to see more about it."), Ui::Muted, 0);

	const Pieces::FCard Card{Blueprint.Name, Blueprint.Icon, Blueprint.Color, {}, {}};
	Lines->AddSlot().AutoHeight().HAlign(HAlign_Center) [ Pieces::Picture(Screens->Pictures, Card, 128) ];
	Say(Blueprint.Name, Ui::Text, 12, Ui::Heading, true);
	Say(TEXT("Saved on ") + Blueprint.Date, Ui::Muted, 4);
	Say(TEXT("Click it, then click in the room to place all of its parts."), Ui::Text, 16);
	Lines->AddSlot().AutoHeight().Padding(0, 16, 0, 0) [ HotbarLine({Blueprint.Path}) ];
	if (!Blueprint.Description.IsEmpty()) Say(Blueprint.Description, Ui::Muted, 16);
}

void SBuildMenu::ShowDetail()
{
	if (IsBlueprints()) return ShowBlueprint({});
	const TSharedRef<SVerticalBox> Lines = SNew(SVerticalBox);
	Detail->SetContent(SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Raised).Padding(16) [ Lines ]);
	const auto Say = [&Lines](const FText& Words, const FLinearColor& Color, float Above, int32 Size = Ui::Body, bool bBold = false)
	{
		Lines->AddSlot().AutoHeight().Padding(0, Above, 0, 0) [ MenuWords(Words, DetailInside, Color, Size, bBold) ];
	};
	if (Shown.IsEmpty()) return Say(IsCustomizer() ? INVTEXT("Point at a swatch or material to see what it does.") : INVTEXT("Point at a part to see what it does and costs."), Ui::Muted, 0);

	if (const FScreenPart* Part = Screens->Catalog.Parts.Find(Shown.Id))
	{
		// Small, because the longest texts fill the height with it.
		constexpr float Size = 96, Beside = DetailInside - Size - 12;
		const TSharedRef<SVerticalBox> Names = SNew(SVerticalBox) + SVerticalBox::Slot().AutoHeight() [ MenuWords(FText::FromString(Part->FullName), Beside, Ui::Text, Ui::Heading, true) ];
		for (const FScreenCategory& Shelf : Screens->Catalog.Categories)
			for (const FScreenGroup& Group : Shelf.Groups)
				if (Group.Parts.Contains(Shown.Id)) Names->AddSlot().AutoHeight().Padding(0, 4, 0, 0) [ MenuWords(FText::FromString(Group.Name), Beside) ];
		Lines->AddSlot().AutoHeight()
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top) [ Screens->Picture(Shown, Size) ]
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0, 0, 0) [ Names ]
		];
		if (!Part->About.IsEmpty()) Say(FText::FromString(Part->About), Ui::Text, 12, Ui::Small);
		if (!Part->Facts.IsEmpty()) Lines->AddSlot().AutoHeight().Padding(0, 12, 0, 0) [ SNullWidget::NullWidget ];
		for (const FScreenFact& Fact : Part->Facts)
			Lines->AddSlot().AutoHeight().Padding(0, 4, 0, 0)
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().FillWidth(1) [ Ui::Label(FText::FromString(Fact.Name), Ui::Body, Ui::Muted) ]
				+ SHorizontalBox::Slot().AutoWidth() [ Ui::Label(FText::FromString(Fact.Value)) ]
			];
		if (Part->Cost.IsEmpty()) Say(INVTEXT("Its cost isn't known."), Ui::Muted, 16);
		else Say(Part->PerLength > 0 ? FText::Format(INVTEXT("Cost per {0} m"), Part->PerLength / 100) : INVTEXT("Cost"), Ui::Muted, 16);
		for (const FScreenCost& Cost : Part->Cost)
		{
			const FScreenItem Item = Screens->Catalog.Items.FindRef(Cost.ItemPath);
			Lines->AddSlot().AutoHeight().Padding(0, 4, 0, 0)
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth() [ SNew(SBox).WidthOverride(28).HeightOverride(28) [ SNew(SImage).Image(Screens->Pictures->Texture(Item.Icon)) ] ]
				+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(8, 0) [ Ui::Label(FText::FromString(Item.Name)) ]
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Ui::Label(FText::AsNumber(Cost.Amount), Ui::Body, Ui::Text, true) ]
			];
		}
	}
	else
	{
		const bool bMaterial = IsMenuMaterial(Shown);
		Lines->AddSlot().AutoHeight() [ Screens->Picture(Shown, DetailInside) ];
		Say(Screens->NameOf(Shown), Ui::Text, 12, Ui::Heading, true);
		Say(bMaterial ? INVTEXT("Material") : IsMenuFinish(Shown.Id) ? INVTEXT("Metal finish") : INVTEXT("Swatch"), Ui::Muted, 4);
		Say(bMaterial ? INVTEXT("Click it, then click parts to swap them for the same shape in this material.") : INVTEXT("Click it, then click parts to paint them."), Ui::Text, 16);
		if (!bKept) Say(bMaterial ? INVTEXT("Right click it to put it on the parts in the hotbar.") : INVTEXT("Right click it to put it on new parts."), Ui::Text, 8);
		else if (bMaterial)
			Lines->AddSlot().AutoHeight().HAlign(HAlign_Left).Padding(0, 16, 0, 0)
			[
				Pieces::Button(INVTEXT("Put it on the hotbar's parts"), Ui::Button(), "Menu.ChangeHotbar", [this] { Screens->Hands().ChangeHotbar(Screens->NameOf(Shown).ToString()); })
			];
		else
		{
			Say(INVTEXT("New parts that get it"), Ui::Text, 16, Ui::Body, true);
			for (const TCHAR* const (&Group)[2] : NewPartGroups)
				Lines->AddSlot().AutoHeight().HAlign(HAlign_Left).Padding(0, 4, 0, 0)
				[
					MenuChoice(Group[1], [this, Name = Group[0]] { return Screens->State().NewSwatches.FindRef(Name) == Shown.Id; },
						FOnClicked::CreateLambda([this, Name = Group[0]] { Screens->Hands().SetNewSwatch(Name, Shown.Id); return FReply::Handled(); }),
						FString(TEXT("Menu.New.")) + Group[0], Ui::Small)
				];
			Say(INVTEXT("Parts that are there already keep theirs."), Ui::Muted, 8, Ui::Small);
		}
	}

	Lines->AddSlot().AutoHeight().Padding(0, 16, 0, 0) [ HotbarLine(Shown) ];
	const TSharedRef<STextBlock> Rows = Ui::Label(FPlayKeys::Shown(Shortcuts::NextRow, INVTEXT("{0} goes to the next hotbar row."), INVTEXT("Alt and the mouse wheel change the hotbar row.")), Ui::Small, Ui::Muted);
	Rows->SetAutoWrapText(true);
	Lines->AddSlot().AutoHeight().Padding(0, 4, 0, 0) [ Rows ];
}
