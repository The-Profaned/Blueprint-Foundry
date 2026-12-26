#include "SBlueprintScreens.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "DesignTools.h"
#include "Framework/Application/SlateApplication.h"
#include "Misc/Paths.h"
#include "SBlueprintPieces.h"
#include "SPickers.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SMultiLineEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
/** Slate puts Windows' line ends in, which must not look like a change. */
FString OneLineEnd(const FString& Text)
{
	return Text.Replace(TEXT("\r\n"), TEXT("\n")).Replace(TEXT("\r"), TEXT("\n"));
}

TSharedRef<SWidget> Head(const TCHAR* Words)
{
	return Ui::Label(FText::FromString(Words), Ui::Heading, Ui::Text, true);
}

TSharedRef<STextBlock> Note(const TAttribute<FText>& Words)
{
	const TSharedRef<STextBlock> Text = Ui::Label(Words, Ui::Small, Ui::Muted);
	Text->SetAutoWrapText(true);
	return Text;
}

EVisibility When(bool bShown)
{
	return bShown ? EVisibility::Visible : EVisibility::Collapsed;
}
}

void SSetupScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	const TSharedRef<SButton> SaveButton = Pieces::Button(TAttribute<FText>::CreateLambda([this] { return Saving.IsEmpty() ? INVTEXT("Save") : INVTEXT("Saving..."); }), Ui::MainButton(), "Setup.Save", [this] { ControlS(); });
	SaveButton->SetEnabled(TAttribute<bool>::CreateLambda([this] { return CanSave(); }));
	ChildSlot
	[
		SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SBorder).BorderImage(Pieces::Fill()).BorderBackgroundColor(Ui::Shade).Padding(48)
			[
				Pieces::Panel(SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight() [ Ui::Label(INVTEXT("Blueprint settings"), Ui::Title, Ui::Text, true) ]
					+ SVerticalBox::Slot().FillHeight(1).Padding(0, 16)
					[
						SNew(SHorizontalBox).IsEnabled_Lambda([this] { return bFilled; })
						+ SHorizontalBox::Slot().FillWidth(1) [ NameAndPlace() ]
						+ SHorizontalBox::Slot().FillWidth(1).Padding(32, 0) [ Looks() ]
						+ SHorizontalBox::Slot().FillWidth(1) [ CostAndProblems() ]
					]
					+ SVerticalBox::Slot().AutoHeight()
					[
						SNew(SHorizontalBox)
						+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(0, 0, 16, 0) [ SNew(SBox) [ SNew(SBlueprintMessage, *Screens, EScreen::Setup).Tag("Setup.Message") ] ]
						+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 8, 0)
						[ Pieces::Button(INVTEXT("All blueprints"), Ui::Button(), "Setup.Others", [this] { if (Saving.IsEmpty()) Leave(EScreen::Open); }) ]
						+ SHorizontalBox::Slot().AutoWidth()
						[ Pieces::Button(INVTEXT("Back without saving"), Ui::Button(), "Setup.Back", [this] { Escape(); }) ]
						+ SHorizontalBox::Slot().AutoWidth().Padding(8, 0, 0, 0)
						[ SNew(SBox).MinDesiredWidth(180) [ SaveButton ] ]
					])
			]
		]
		+ SOverlay::Slot() [ SAssignNew(Icons, SIconPicker, *Screens).Screen(TEXT("Setup")) ]
		+ SOverlay::Slot()
		[
			SNew(SBox).Visibility_Lambda([this] { return When(!Asking.IsEmpty()); })
			[
				Pieces::Question(INVTEXT("A blueprint with this name is there already. Replace it? The old one is kept as a backup."), {
					Pieces::Button(INVTEXT("Replace"), Ui::MainButton(), "Setup.Replace", [this] { Save(FString(Asking), true); }),
					Pieces::Button(INVTEXT("Cancel"), Ui::Button(), "Setup.KeepOld", [this] { Escape(); })})
			]
		]
	];
	Screens->OnCatalog.AddSP(this, &SSetupScreen::ListSizes);
	Screens->OnWorlds.AddSP(this, &SSetupScreen::ListFolders);
	Screens->OnAbout.AddSP(this, &SSetupScreen::HearAbout);
	Screens->GetPawn().OnReply.AddSP(this, &SSetupScreen::Hear);
}

TSharedRef<SWidget> SSetupScreen::NameAndPlace()
{
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight() [ Head(TEXT("Name")) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[
			SAssignNew(NameField, SEditableTextBox).Tag("Setup.Name").Style(&Ui::Field()).SelectAllTextWhenFocused(true).ClearKeyboardFocusOnCommit(false)
			.OnKeyCharHandler_Static(&FDesignerScreens::SkipHeldKey)
			.OnTextChanged_Lambda([this](const FText& Words)
			{
				Name = Words.ToString();
				bTouched |= !Name.Equals(FirstName);
			})
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 4, 0, 0)
		[
			SNew(STextBlock).Tag("Setup.NameProblem").Font(Ui::Font()).ColorAndOpacity(Ui::Blocked).AutoWrapText(true)
			.Text_Lambda([this] { return FText::FromString(NameProblem()); })
			.Visibility_Lambda([this] { return When(bFilled && !NameProblem().IsEmpty()); })
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 0) [ Head(TEXT("Saved in")) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0) [ SAssignNew(FolderChoices, SWrapBox).Tag("Setup.World").UseAllottedSize(true) ]
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(STextBlock).Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Muted).AutoWrapText(true).WrappingPolicy(ETextWrappingPolicy::AllowPerCharacterWrapping)
			.Text_Lambda([this]
			{
				if (Folder.IsEmpty()) return FText::FromString(FString::Printf(TEXT("There is no world to save into yet. The game makes a folder for each world here:\n%s"), *Screens->Worlds.Folder));
				FString Shown = Path();
				FPaths::MakePlatformFilename(Shown);
				return FText::FromString(Shown);
			})
		]
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SVerticalBox).Visibility_Lambda([this] { return When(CategoryChoices->GetChildren()->Num() > 0); })
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 0) [ Head(TEXT("Category in the build menu")) ]
			+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
			[
				SNew(SBox).MaxDesiredHeight(120)
				[
					SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
					+ SScrollBox::Slot() [ SAssignNew(CategoryChoices, SWrapBox).UseAllottedSize(true) ]
				]
			]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 0) [ Head(TEXT("Description")) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[
			SNew(SBox).HeightOverride(240)
			[
				SAssignNew(DescriptionField, SMultiLineEditableTextBox).Tag("Setup.Description").Style(&Ui::Field()).AutoWrapText(true)
				.HintText(INVTEXT("What it makes, and what it needs"))
				.OnTextChanged_Lambda([this](const FText& Words)
				{
					Now.Description = OneLineEnd(Words.ToString());
					bTouched |= !Now.Description.Equals(Sent.Description);
				})
				.OnTextCommitted_Lambda([this](const FText&, ETextCommit::Type) { Send(); })
			]
		];
}

TSharedRef<SWidget> SSetupScreen::Looks()
{
	const Pieces::FCard Card{
		TAttribute<FString>::CreateLambda([this] { return FileName(); }),
		TAttribute<FString>::CreateLambda([this] { return Now.Icon; }),
		TAttribute<FLinearColor>::CreateLambda([this] { return Now.Color; }),
		INVTEXT("Today"),
		TAttribute<FText>::CreateLambda([this] { return FText::FromString(Now.Description); })};
	return SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
		+ SScrollBox::Slot() [ Head(TEXT("In the list of blueprints")) ]
		+ SScrollBox::Slot().Padding(0, 8, 0, 0) [ Pieces::Card(Screens->Pictures, Card) ]
		+ SScrollBox::Slot().Padding(0, 24, 0, 0) [ Head(TEXT("Icon")) ]
		+ SScrollBox::Slot().Padding(0, 8, 0, 0)
		[
			SNew(SButton).Tag("Setup.Icon").ButtonStyle(&Ui::Button()).IsFocusable(false)
			.OnClicked_Lambda([this]
			{
				Icons->Ask(Now.IconId, FString(), [this](const FScreenIcon& Icon)
				{
					Now.IconId = Icon.Id;
					Now.Icon = Icon.Icon;
					bTouched = true;
					Send();
				});
				FocusSoon(Icons->Field());
				return FReply::Handled();
			})
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Pieces::Picture(Screens->Pictures, Card, 48) ]
				+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0)
				[
					SNew(STextBlock).Font(Ui::Font()).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
					.Text_Lambda([this]
					{
						const FScreenIcon* Icon = Screens->Catalog.Icons.FindByPredicate([this](const FScreenIcon& Each) { return Each.Id == Now.IconId; });
						return Icon ? FText::FromString(Icon->Name) : INVTEXT("Unknown icon");
					})
				]
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Ui::Label(INVTEXT("Change"), Ui::Body, Ui::Muted) ]
			]
		]
		+ SScrollBox::Slot().Padding(0, 24, 0, 0) [ Head(TEXT("Color")) ]
		+ SScrollBox::Slot().Padding(0, 8, 0, 0) 
		[
			SAssignNew(Mix, SColorMix, [this] { return Now.Color; }, [this](const FLinearColor& To)
			{
				Now.Color = To.CopyWithNewOpacity(Now.Color.A);
				bTouched = true;
			}, [this] { Send(); }).Screen(TEXT("Setup"))
		]
		+ SScrollBox::Slot().Padding(0, 24, 0, 0) [ Head(TEXT("Designer")) ]
		+ SScrollBox::Slot() [ SAssignNew(Sizes, SVerticalBox) ]
		+ SScrollBox::Slot().Padding(0, 8, 0, 0) [ Note(INVTEXT("In a smaller designer, some parts may lie outside. The problems list then says so.")) ]
		+ SScrollBox::Slot().Padding(0, 4, 0, 0)
		[
			SNew(STextBlock).Tag("Setup.SizeProblem").Font(Ui::Font()).ColorAndOpacity(Ui::Warning).AutoWrapText(true)
			.Text_Lambda([this] { return FText::FromString(FString::Printf(TEXT("This size adds %d %s. Some parts may lie outside."), MoreProblems, MoreProblems == 1 ? TEXT("problem") : TEXT("problems"))); })
			.Visibility_Lambda([this] { return When(MoreProblems > 0); })
		];
}

TSharedRef<SWidget> SSetupScreen::CostAndProblems()
{
	// It needs no question: the empty room and how to undo it are the next thing the person sees.
	const TSharedRef<SButton> ClearButton = Pieces::Button(INVTEXT("Remove all parts"), Ui::Button(), "Setup.Clear", [this]
	{
		Leave(EScreen::None);
		Screens->GetPawn().Ask(TEXT("clear"));
	});
	ClearButton->SetEnabled(TAttribute<bool>::CreateLambda([this] { return bFilled && Screens->About.Parts > 0; }));
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight() [ Head(TEXT("Total cost")) ]
		+ SVerticalBox::Slot().FillHeight(1).Padding(0, 8, 0, 24)
		[
			SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
			+ SScrollBox::Slot() [ SAssignNew(Cost, SVerticalBox) ]
		]
		+ SVerticalBox::Slot().AutoHeight() [ Head(TEXT("Problems")) ]
		+ SVerticalBox::Slot().FillHeight(1).Padding(0, 8, 0, 0)
		[
			SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
			+ SScrollBox::Slot() [ SAssignNew(Problems, SVerticalBox) ]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 16, 0, 0) [ ClearButton ];
}

void SSetupScreen::Hear(const FJsonObject& Reply)
{
	const FString Is = Reply.GetStringField(TEXT("is"));
	if (Is == TEXT("opened"))
	{
		// The fields belong to the blueprint that was open before.
		bFilled = false;
		Saving.Empty();
		Saved.Empty();
	}
	else if (Is == TEXT("saved"))
	{
		Saved = Reply.GetStringField(TEXT("path"));
		if (Saving != Saved) return;
		Saving.Empty();
		Sort();
		const TFunction<void()> Do = MoveTemp(Screens->AfterSave);
		Leave(EScreen::None);
		if (Do) Do();
	}
	else if (Is == TEXT("exists") && !Saving.IsEmpty() && Reply.GetStringField(TEXT("path")) == Saving)
	{
		Asking = Saving;
		Saving.Empty();
		FocusSoon();
	}
	else if (Is == TEXT("failed")) Saving.Empty();
}

void SSetupScreen::HearAbout()
{
	if (Screens->Shown() != EScreen::Setup) return;
	if (!bFilled || !bTouched) Fill();
	if (ProblemsBefore && Screens->About.Mark == Now.Mark)
	{
		MoreProblems = Screens->About.Problems.Num() - *ProblemsBefore;
		ProblemsBefore.Reset();
	}
	ListCost();
	ListProblems();
}

void SSetupScreen::Fill()
{
	const FScreenAbout& About = Screens->About;
	Now = Sent = {OneLineEnd(About.Description), About.Icon, About.IconId, About.Color, About.Mark};
	Mix->Read();
	DescriptionField->SetText(FText::FromString(Now.Description));
	if (bFilled) return;

	const FString& SavePath = Screens->GetPawn().SavePath;
	Name = FirstName = SavePath.IsEmpty() ? About.Name : FPaths::GetBaseFilename(SavePath);
	NameField->SetText(FText::FromString(Name));
	Folder = FPaths::GetPath(SavePath);
	bCategoryChosen = false;
	ProblemsBefore.Reset();
	MoreProblems = 0;
	bTouched = false;
	bFilled = true;
	ListFolders();
	Screens->AskWorlds();
	if (SavePath.IsEmpty()) FocusSoon(NameField);
}

void SSetupScreen::Send()
{
	// A field also commits when the screen closes, and by then another blueprint may be open.
	if (!bFilled) return;
	// Comparing strings with != would take a change of only capitals for no change.
	const bool bWords = !Now.Description.Equals(Sent.Description), bIcon = Now.IconId != Sent.IconId, bColor = Now.Color != Sent.Color, bMark = Now.Mark != Sent.Mark;
	// A new blueprint keeps the name that was typed, also when the player goes on building first.
	const bool bName = Screens->GetPawn().SavePath.IsEmpty() && NameProblem().IsEmpty() && !FileName().Equals(Screens->About.Name);
	if (!bWords && !bIcon && !bColor && !bMark && !bName) return;
	Screens->GetPawn().Ask(TEXT("settings"), [&](FJsonObject& Request)
	{
		if (bName) Request.SetStringField(TEXT("name"), FileName());
		if (bWords) Request.SetStringField(TEXT("description"), Now.Description);
		if (bIcon) Request.SetNumberField(TEXT("iconId"), Now.IconId);
		if (bMark) Request.SetNumberField(TEXT("mark"), Now.Mark);
		if (!bColor) return;
		const TSharedRef<FJsonObject> Color = MakeShared<FJsonObject>();
		Color->SetNumberField(TEXT("r"), Now.Color.R);
		Color->SetNumberField(TEXT("g"), Now.Color.G);
		Color->SetNumberField(TEXT("b"), Now.Color.B);
		Color->SetNumberField(TEXT("a"), Now.Color.A);
		Request.SetObjectField(TEXT("color"), Color);
	});
	Sent = Now;
}

void SSetupScreen::Leave(EScreen To)
{
	// A field that is still being typed in hands over its words only when it loses the keyboard.
	FSlateApplication::Get().SetKeyboardFocus(AsShared());
	Send();
	bFilled = false;
	Icons->Close();
	Asking.Empty();
	Saving.Empty();
	Screens->Show(To);
}

void SSetupScreen::Escape()
{
	if (!Asking.IsEmpty()) Asking.Empty();
	else if (Icons->IsAsking()) Icons->Escape();
	// The answer may be a question, which would be lost in the room.
	else if (Saving.IsEmpty() || !Screens->GetPawn().IsHelperRunning()) Leave(EScreen::None);
}

void SSetupScreen::ControlS()
{
	if (!CanSave()) return;
	// A field that is still being typed in hands over its words only when it loses the keyboard.
	FSlateApplication::Get().SetKeyboardFocus(AsShared());
	// As in the room, a file that this blueprint was saved to before is replaced without asking.
	Save(Path(), Path() == Saved);
}

FString SSetupScreen::Path() const
{
	return Folder / FileName() + TEXT(".sbp");
}

FString SSetupScreen::NameProblem() const
{
	return Pieces::NameProblem(FileName(), FPaths::GetBaseFilename(Screens->GetPawn().SavePath), Path().Len());
}

bool SSetupScreen::CanSave() const
{
	return bFilled && !Icons->IsAsking() && Asking.IsEmpty() && Saving.IsEmpty() && !Folder.IsEmpty() && NameProblem().IsEmpty();
}

void SSetupScreen::Save(const FString& To, bool bReplace)
{
	Send();
	Asking.Empty();
	Saving = To;
	Screens->GetPawn().Save(To, bReplace);
}

void SSetupScreen::SetMark(int32 To)
{
	if (Now.Mark == To) return;
	Now.Mark = To;
	bTouched = true;
	ProblemsBefore = Screens->About.Problems.Num();
	MoreProblems = 0;
	Send();
}

void SSetupScreen::ListFolders()
{
	if (!bFilled) return;
	FolderChoices->ClearChildren();
	for (const FString& Each : Pieces::Folders(Screens->Worlds, Folder))
	{
		const FString Its = FPaths::GetCleanFilename(Each);
		FolderChoices->AddSlot().Padding(0, 0, 8, 8)
		[
			Pieces::Choice(FText::FromString(Its), FName(*FString::Printf(TEXT("Setup.World.%s"), *Its)), [this, Each] { return Folder == Each; }, [this, Each]
			{
				Folder = Each;
				bCategoryChosen = false;
				bTouched = true;
				ListCategories();
			})
		];
	}
	ListCategories();
}

void SSetupScreen::ListCategories()
{
	CategoryChoices->ClearChildren();
	const FScreenWorld* Its = World();
	if (!bCategoryChosen)
	{
		const FScreenBlueprint* Mine = Its ? Its->Blueprints.FindByPredicate([&Path = Screens->GetPawn().SavePath](const FScreenBlueprint& Each) { return !Path.IsEmpty() && FPaths::IsSamePath(Each.Path, Path); }) : nullptr;
		Category = Mine ? Mine->Subcategory : FString();
	}
	if (!Its || Its->Categories.IsEmpty()) return;
	const auto Add = [this](const FString& Id, const FString& Words)
	{
		CategoryChoices->AddSlot().Padding(0, 0, 8, 8)
		[
			SNew(SBox).MaxDesiredWidth(400).Clipping(EWidgetClipping::ClipToBounds)
			[
				Pieces::Choice(FText::FromString(Words), FName(*FString::Printf(TEXT("Setup.Category.%s"), *Words)), [this, Id] { return Category == Id; }, [this, Id]
				{
					Category = Id;
					bCategoryChosen = true;
					bTouched = true;
				})
			]
		];
	};
	Add(FString(), TEXT("Not sorted"));
	for (const FScreenShelf& Each : Its->Categories)
	{
		// The helper makes the first subcategory when something goes into it.
		if (Each.Subcategories.IsEmpty()) Add(Each.Id, Each.Name);
		for (const FScreenSubcategory& Part : Each.Subcategories) Add(Part.Id, Each.Name + TEXT(" / ") + Part.Name);
	}
}

const FScreenWorld* SSetupScreen::World() const
{
	return Folder.IsEmpty() ? nullptr : Screens->Worlds.Worlds.FindByPredicate([this](const FScreenWorld& Each) { return FPaths::IsSamePath(Screens->Worlds.Folder / Each.Name, Folder); });
}

void SSetupScreen::Sort()
{
	const FScreenWorld* Its = World();
	if (!Its) return;
	const FString Called = FPaths::GetBaseFilename(Saved);
	const FScreenBlueprint* Before = Its->Blueprints.FindByPredicate([&Called](const FScreenBlueprint& Each) { return Each.Name == Called; });
	// One that was there before stays where it is, unless the player chose a category. The name of a new one may still be in the
	// category of a blueprint that is gone.
	if (Before && (!bCategoryChosen || Category == Before->Subcategory)) return;
	Screens->GetPawn().Ask(TEXT("sort"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("world"), Its->Name);
		Request.SetStringField(TEXT("blueprint"), Called);
		if (!Category.IsEmpty()) Request.SetStringField(TEXT("id"), Category);
	});
}

void SSetupScreen::ListSizes()
{
	Sizes->ClearChildren();
	for (const FScreenDesigner& Designer : Screens->Catalog.Designers)
		Sizes->AddSlot().AutoHeight().Padding(0, 8, 0, 0)
		[
			Pieces::Choice(Pieces::SizeText(Designer), FName(*FString::Printf(TEXT("Setup.Size.%d"), Designer.Mark)),
				[this, Mark = Designer.Mark] { return Now.Mark == Mark; }, [this, Mark = Designer.Mark] { SetMark(Mark); })
		];
}

void SSetupScreen::ListCost()
{
	const FScreenAbout& About = Screens->About;
	Cost->ClearChildren();
	for (const FScreenCost& Each : About.Cost)
	{
		const FScreenItem* Item = Screens->Catalog.Items.Find(Each.ItemPath);
		Cost->AddSlot().AutoHeight().Padding(0, 0, 12, 4)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth()
			[ SNew(SBox).WidthOverride(28).HeightOverride(28) [ SNew(SImage).Image(Screens->Pictures->Texture(Item ? Item->Icon : FString())) ] ]
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(8, 0)
			[ Ui::Label(FText::FromString(Item ? Item->Name : FPaths::GetExtension(Each.ItemPath))) ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Ui::Label(FText::AsNumber(Each.Amount)) ]
		];
	}
	if (About.Cost.IsEmpty()) Cost->AddSlot().AutoHeight() [ Ui::Label(INVTEXT("Nothing"), Ui::Body, Ui::Muted) ];
	if (About.Unknown > 0)
		Cost->AddSlot().AutoHeight()
		[ Note(FText::FromString(FString::Printf(TEXT("Without %d %s of part whose cost isn't known."), About.Unknown, About.Unknown == 1 ? TEXT("kind") : TEXT("kinds")))) ];
}

void SSetupScreen::ListProblems()
{
	struct FGroup
	{
		const FScreenProblem* First;
		TArray<FString> Ids;
	};
	TArray<FGroup> Groups;
	for (const FScreenProblem& Problem : Screens->About.Problems)
	{
		FGroup* Group = Groups.FindByPredicate([&Problem](const FGroup& Each) { return Each.First->Text == Problem.Text && Each.First->Severity == Problem.Severity; });
		if (!Group) Group = &Groups.Add_GetRef({&Problem});
		Group->Ids.AddUnique(Problem.Id);
	}
	const auto IsError = [](const FGroup& Group) { return Group.First->Severity == TEXT("error"); };
	Groups.StableSort([&IsError](const FGroup& A, const FGroup& B) { return IsError(A) && !IsError(B); });

	Problems->ClearChildren();
	for (const FGroup& Group : Groups)
	{
		const FString Who = Group.Ids.Num() == 1 ? Group.First->Name : FString::Printf(TEXT("%d parts"), Group.Ids.Num());
		Problems->AddSlot().AutoHeight().Padding(0, 0, 12, 8)
		[
			SNew(SButton).Tag(FName(*FString::Printf(TEXT("Setup.Problem.%d"), Problems->NumSlots()))).ButtonStyle(&Ui::Button()).IsFocusable(false)
			.HAlign(HAlign_Fill).ContentPadding(FMargin(8, 6))
			.OnClicked_Lambda([this, Ids = Group.Ids]
			{
				// Opening a screen turns selecting off, so this one goes first.
				Leave(EScreen::None);
				UDesignTools& Tools = Screens->GetPawn().GetTools();
				Tools.SetSelecting(true);
				Tools.Select(Ids);
				Tools.BringIntoView();
				return FReply::Handled();
			})
			[
				SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight()
				[ SNew(STextBlock).Text(FText::FromString(Group.First->Text)).Font(Ui::Font()).ColorAndOpacity(IsError(Group) ? Ui::Blocked : Ui::Warning).AutoWrapText(true) ]
				+ SVerticalBox::Slot().AutoHeight()
				[ Note(FText::FromString(FString::Printf(TEXT("%s, %s. Click to see it."), IsError(Group) ? TEXT("The game refuses this") : TEXT("Allowed"), *Who))) ]
			]
		];
	}
	if (Groups.IsEmpty()) Problems->AddSlot().AutoHeight() [ Ui::Label(INVTEXT("No problems"), Ui::Body, Ui::Muted) ];
}
