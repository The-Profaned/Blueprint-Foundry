#include "SBlueprintScreens.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Misc/Paths.h"
#include "PartView.h"
#include "RecycleBin.h"
#include "SBlueprintPieces.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SSpacer.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"
#include "Widgets/Views/STileView.h"

void SOpenScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	ChildSlot
	[
		SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SBorder).BorderImage(Pieces::Fill()).BorderBackgroundColor(Ui::Shade).Padding(48)
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth() [ SNew(SBox).WidthOverride(400) [ Pieces::Panel(Left()) ] ]
				+ SHorizontalBox::Slot().FillWidth(1).Padding(16, 0, 0, 0) [ Pieces::Panel(Right()) ]
			]
		]
		+ SOverlay::Slot()
		[
			SNew(SBox).Visibility_Lambda([this] { return Next ? EVisibility::Visible : EVisibility::Collapsed; })
			[
				Pieces::Question(INVTEXT("The open blueprint has changes that aren't saved. Save them first?"), {
					Pieces::Button(INVTEXT("Save first"), Ui::MainButton(), "Open.Ask.Save", [this]
					{
						const TFunction<void()> Do = MoveTemp(Next);
						Leave(EScreen::Setup);
						Screens->AfterSave = Do;
					}),
					Pieces::Button(INVTEXT("Don't save"), Ui::Button(), "Open.Ask.Discard", [this]
					{
						const TFunction<void()> Do = MoveTemp(Next);
						Next = nullptr;
						Screens->GetPawn().Ask(TEXT("forget"));
						Do();
					}),
					Pieces::Button(INVTEXT("Cancel"), Ui::Button(), "Open.Ask.Cancel", [this] { Escape(); })})
			]
		]
		+ SOverlay::Slot() [ Pieces::SureToDelete(*Screens, Deleting, TEXT("Open.Sure")) ]
	];
	Screens->OnCatalog.AddSP(this, &SOpenScreen::ListSizes);
	Screens->OnWorlds.AddSP(this, &SOpenScreen::ListWorlds);
	Screens->GetPawn().OnReply.AddSP(this, &SOpenScreen::Hear);
}

TSharedRef<SWidget> SOpenScreen::Left()
{
	const Pieces::FCard Current{
		TAttribute<FString>::CreateLambda([this] { return Screens->About.Name; }),
		TAttribute<FString>::CreateLambda([this] { return Screens->About.Icon; }),
		TAttribute<FLinearColor>::CreateLambda([this] { return Screens->About.Color; }), {}, {}};
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 24)
		[
			SNew(SVerticalBox).Visibility_Lambda([this] { return Screens->GetPawn().HasBlueprint() ? EVisibility::Visible : EVisibility::Collapsed; })
			+ SVerticalBox::Slot().AutoHeight()
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth() [ Pieces::Picture(Screens->Pictures, Current, 72) ]
				+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0, 0, 0)
				[
					SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight()
					[
						SNew(STextBlock).Font(Ui::Font(Ui::Heading, true)).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
						.Text_Lambda([this] { return FText::FromString(Screens->About.Name); })
					]
					+ SVerticalBox::Slot().AutoHeight().Padding(0, 4, 0, 0)
					[
						SNew(STextBlock).Font(Ui::Font())
						.Text_Lambda([this] { return Screens->About.IsChanged ? INVTEXT("Unsaved changes") : INVTEXT("No unsaved changes"); })
						.ColorAndOpacity_Lambda([this] { return FSlateColor(Screens->About.IsChanged ? Ui::Text : Ui::Muted); })
					]
				]
			]
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 16, 0, 0)
			[ Pieces::Button(INVTEXT("Continue"), Ui::MainButton(), "Open.Continue", [this] { Leave(EScreen::None); }) ]
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
			[
				SNew(SVerticalBox).Visibility_Lambda([this] { return Screens->GetPawn().IsOpenArea() ? EVisibility::Collapsed : EVisibility::Visible; })
				+ SVerticalBox::Slot().AutoHeight() [ Pieces::Button(INVTEXT("Settings and save"), Ui::Button(), "Open.Setup", [this] { Leave(EScreen::Setup); }) ]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0) [ Pieces::Button(INVTEXT("Rail or road kit"), Ui::Button(), "Open.Kit", [this] { Leave(EScreen::Kit); }) ]
			]
		]
		+ SVerticalBox::Slot().AutoHeight() [ Ui::Label(INVTEXT("New blueprint"), Ui::Heading, Ui::Text, true) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 4, 0, 0) [ Ui::Label(INVTEXT("In a designer of this size:"), Ui::Body, Ui::Muted) ]
		+ SVerticalBox::Slot().AutoHeight() [ SAssignNew(Sizes, SVerticalBox) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 0) [ Ui::Label(INVTEXT("Test together"), Ui::Heading, Ui::Text, true) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 4, 0, 0) [ Ui::Label(INVTEXT("Finished blueprints, side by side:"), Ui::Body, Ui::Muted) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[ Pieces::Button(INVTEXT("Open area"), Ui::Button(), "Open.Area", [this] { Screens->Replace([this] { Screens->GetPawn().Ask(TEXT("area")); }); }) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 0)
		[
			Pieces::Button(INVTEXT("Open from another folder"), Ui::Button(), "Open.Folder", [this] { Screens->Replace([this] { Screens->GetPawn().ChooseFile(); }); })
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[ Pieces::Button(INVTEXT("Settings"), Ui::Button(), "Open.Options", [this] { Leave(EScreen::Options); }) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[ Pieces::Button(INVTEXT("Quit"), Ui::Button(), "Open.Quit", [this] { Screens->Quit(); }) ]
		+ SVerticalBox::Slot().FillHeight(1) [ SNew(SSpacer) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 8)
		[
			SNew(STextBlock).Tag("Open.NoModels").Font(Ui::Font()).ColorAndOpacity(Ui::Warning).AutoWrapText(true)
			.Text(INVTEXT("The folder with the exported models wasn't found, so parts are plain shapes. Choose it under \"Settings\"."))
			.Visibility_Lambda([this] { return Screens->GetPawn().GetParts().ModelsFolder.IsEmpty() ? EVisibility::Visible : EVisibility::Collapsed; })
		]
		+ SVerticalBox::Slot().AutoHeight() [ SNew(SBlueprintMessage, *Screens, EScreen::Open).Tag("Open.Message") ];
}

TSharedRef<SWidget> SOpenScreen::Right()
{
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center) [ Ui::Label(INVTEXT("Your blueprints"), Ui::Title, Ui::Text, true) ]
			+ SHorizontalBox::Slot().AutoWidth()
			[
				SNew(SBox).WidthOverride(360)
				[
					SAssignNew(SearchField, SEditableTextBox).Tag("Open.Search").Style(&Ui::Field()).HintText(INVTEXT("Search names and descriptions")).ClearKeyboardFocusOnCommit(false)
					.OnTextChanged_Lambda([this](const FText& Words) { Search = Words.ToString(); ListCards(); })
				]
			]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 12, 0, 0) [ SAssignNew(WorldChoices, SWrapBox).UseAllottedSize(true) ]
		+ SVerticalBox::Slot().FillHeight(1).Padding(-4, 12, -4, 0)
		[
			SNew(SOverlay)
			+ SOverlay::Slot()
			[
				SAssignNew(List, STileView<TSharedPtr<FScreenBlueprint>>)
				.ListItemsSource(&Cards).OnGenerateTile(this, &SOpenScreen::MakeCard)
				.ItemWidth(400).ItemHeight(88).ItemAlignment(EListItemAlignment::EvenlyWide)
				.SelectionMode(ESelectionMode::None).IsFocusable(false).ScrollBarStyle(&Ui::ScrollBar())
			]
			+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center).Padding(48)
			[
				SNew(SBox).WidthOverride(800).Visibility_Lambda([this] { return Cards.IsEmpty() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
				[
					SNew(STextBlock).Font(Ui::Font(Ui::Heading)).ColorAndOpacity(Ui::Muted).AutoWrapText(true).Justification(ETextJustify::Center)
					.Text_Lambda([this] { return EmptyText(); })
				]
			]
		];
}

TSharedRef<ITableRow> SOpenScreen::MakeCard(TSharedPtr<FScreenBlueprint> Blueprint, const TSharedRef<STableViewBase>& Owner)
{
	const Pieces::FCard Card{Blueprint->Name, Blueprint->Icon, Blueprint->Color, FText::FromString(Blueprint->Date), FText::FromString(Blueprint->Description)};
	// Visible, so that the gap between its two buttons counts as pointing at it too.
	const TSharedRef<SHorizontalBox> Row = SNew(SHorizontalBox).Visibility(EVisibility::Visible);
	Row->AddSlot().FillWidth(1)
	[
		SNew(SButton).Tag(FName(*FString::Printf(TEXT("Open.Blueprint.%s"), *Blueprint->Name))).ButtonStyle(&Ui::Button()).ContentPadding(0).NormalPaddingOverride(FMargin(2)).PressedPaddingOverride(FMargin(2)).IsFocusable(false)
		.OnClicked_Lambda([this, Path = Blueprint->Path]
		{
			Screens->Replace([this, Path] { Screens->GetPawn().Open(Path); });
			return FReply::Handled();
		})
		[ Pieces::Card(Screens->Pictures, Card) ]
	];
	// Only on the one that is pointed at, because thirty of them would be all that one sees.
	Row->AddSlot().AutoWidth().Padding(4, 0, 0, 0)
	[
		SNew(SBox).Visibility_Lambda([Weak = TWeakPtr<SWidget>(Row)] { return Weak.IsValid() && Weak.Pin()->IsHovered() ? EVisibility::Visible : EVisibility::Collapsed; })
		[
			Pieces::Button(INVTEXT("Delete"), Ui::Button(), FName(*FString::Printf(TEXT("Open.Delete.%s"), *Blueprint->Name)), [this, Path = Blueprint->Path]
			{
				Deleting = Path;
				FocusSoon();
			})
		]
	];
	return Pieces::Tile<TSharedPtr<FScreenBlueprint>>(Owner, Row);
}

void SOpenScreen::ListSizes()
{
	Sizes->ClearChildren();
	for (const FScreenDesigner& Designer : Screens->Catalog.Designers)
		Sizes->AddSlot().AutoHeight().Padding(0, 8, 0, 0)
		[
			Pieces::Button(Pieces::SizeText(Designer), Ui::Button(), FName(*FString::Printf(TEXT("Open.New.%d"), Designer.Mark)), [this, Mark = Designer.Mark]
			{
				Screens->Replace([this, Mark] { Screens->GetPawn().Ask(TEXT("new"), [Mark](FJsonObject& Request) { Request.SetNumberField(TEXT("mark"), Mark); }); });
			})
		];
}

void SOpenScreen::ListWorlds()
{
	bHeardWorlds = true;
	const TArray<FScreenWorld>& All = Screens->Worlds.Worlds;
	const auto IsMine = [this](const FScreenWorld& Each) { return Each.Name == World; };
	if (!All.ContainsByPredicate(IsMine)) World = All.IsEmpty() ? FString() : All[0].Name;
	WorldChoices->ClearChildren();
	if (All.Num() > 1)
		for (const FScreenWorld& Each : All)
			WorldChoices->AddSlot().Padding(0, 0, 8, 8)
			[
				Pieces::Choice(FText::FromString(Each.Name), FName(*FString::Printf(TEXT("Open.World.%s"), *Each.Name)),
					[this, Its = Each.Name] { return World == Its; },
					[this, Its = Each.Name] { World = Its; ListCards(); })
			];
	ListCards();
}

void SOpenScreen::ListCards()
{
	Cards.Reset();
	for (const FScreenWorld& Each : Screens->Worlds.Worlds)
		if (Each.Name == World)
			for (const FScreenBlueprint& Blueprint : Each.Blueprints)
				if (Pieces::Matches(Blueprint.Name + TEXT(" ") + Blueprint.Description, Search)) Cards.Add(MakeShared<FScreenBlueprint>(Blueprint));
	// The one that was worked on last is the one that is most often wanted here. The build menu goes by name, as in the game.
	Cards.StableSort([](const TSharedPtr<FScreenBlueprint>& A, const TSharedPtr<FScreenBlueprint>& B) { return A->Modified > B->Modified; });
	List->ScrollToTop();
	List->RequestListRefresh();
}

FText SOpenScreen::EmptyText() const
{
	const FScreenWorlds& All = Screens->Worlds;
	if (!bHeardWorlds) return INVTEXT("Looking for your blueprints...");
	const FScreenWorld* Mine = All.Worlds.FindByPredicate([this](const FScreenWorld& Each) { return Each.Name == World; });
	if (Mine && !Mine->Blueprints.IsEmpty()) return FText::FromString(FString::Printf(TEXT("No blueprint here has \"%s\" in its name or description."), *Search.TrimStartAndEnd()));
	if (All.Worlds.Num() > 1) return INVTEXT("There are no blueprints in this world yet.");
	return FText::FromString(FString::Printf(TEXT("There are no blueprints yet. The game keeps them in this folder, with a folder for each world:\n%s"), *All.Folder));
}

void SOpenScreen::Hear(const FJsonObject& Reply)
{
	const FString Is = Reply.GetStringField(TEXT("is"));
	// A file that was dropped on the window opens over the question.
	if (Is == TEXT("opened")) Deleting.Empty();
	if (Is != TEXT("deleting")) return;
	TArray<FString> Files;
	Reply.TryGetStringArrayField(TEXT("files"), Files);
	const bool bInBin = MoveToRecycleBin(Files);
	Screens->GetPawn().Ask(TEXT("deleted"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("path"), Reply.GetStringField(TEXT("path")));
		Request.SetBoolField(TEXT("isInBin"), bInBin);
	});
	Screens->AskWorlds();
	// The open blueprint may have lost its file.
	if (Screens->GetPawn().HasBlueprint()) Screens->AskAbout();
}

FReply SOpenScreen::OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
	if (Deleting.IsEmpty() || Event.GetKey() != EKeys::Enter) return SBlueprintScreen::OnPreviewKeyDown(Geometry, Event);
	Deleting.Empty();
	return FReply::Handled();
}

void SOpenScreen::AskFirst(const TFunction<void()>& Do)
{
	Deleting.Empty();
	Next = Do;
	FocusSoon();
}

void SOpenScreen::Leave(EScreen To)
{
	Next = nullptr;
	Deleting.Empty();
	Screens->Show(To);
}

void SOpenScreen::Escape()
{
	if (Next) Next = nullptr;
	else if (!Deleting.IsEmpty()) Deleting.Empty();
	// As in the build menu, a search goes first.
	else if (!Search.IsEmpty()) SearchField->SetText(FText());
	else Leave(EScreen::None);
}
