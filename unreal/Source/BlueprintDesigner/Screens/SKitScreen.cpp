#include "SKitScreen.h"

#include "Algo/AllOf.h"
#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "JsonObjectConverter.h"
#include "Misc/Paths.h"
#include "SBlueprintPieces.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Layout/SUniformGridPanel.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
/** The right side of the panel. */
constexpr float PanelEnd = 664;
const TCHAR* const UsualTurns = TEXT("1, 2, 3, 4, 5, 10, 15");
const FName CanMake(TEXT("ready")), Changed(TEXT("changed")), Impossible(TEXT("impossible"));

bool CanBeMade(const FScreenKitPiece& Piece)
{
	return FName(*Piece.State) != Impossible;
}

FText Count(int32 Number, const TCHAR* One, const TCHAR* Many)
{
	return FText::FromString(FString::Printf(TEXT("%d %s"), Number, Number == 1 ? One : Many));
}

TSharedRef<STextBlock> Note(const TAttribute<FText>& Words, const FLinearColor& Color = Ui::Muted)
{
	const TSharedRef<STextBlock> Text = Ui::Label(Words, Ui::Small, Color);
	Text->SetAutoWrapText(true);
	return Text;
}

/** The part of the screen without a panel. Dragging turns the piece, and the wheel comes closer. */
class SKitTurner : public SLeafWidget
{
public:
	SLATE_BEGIN_ARGS(SKitTurner) {}
	SLATE_END_ARGS()

	void Construct(const FArguments& InArgs, FKitView& InView, const TSharedRef<SWidget>& InKeys)
	{
		View = &InView;
		Keys = InKeys;
		SetCursor(EMouseCursor::GrabHand);
	}
	virtual FReply OnMouseButtonDown(const FGeometry&, const FPointerEvent&) override
	{
		return FReply::Handled().CaptureMouse(AsShared()).SetUserFocus(Keys.Pin().ToSharedRef());
	}
	virtual FReply OnMouseButtonUp(const FGeometry&, const FPointerEvent&) override { return FReply::Handled().ReleaseMouseCapture(); }
	virtual FReply OnMouseMove(const FGeometry& Geometry, const FPointerEvent& Event) override
	{
		if (!HasMouseCapture()) return FReply::Unhandled();
		// All the way across is once around.
		const FVector2D By = Event.GetCursorDelta() / FMath::Max(1.f, Geometry.GetAbsoluteSize().X) * 360;
		View->Turn(By.X, -By.Y);
		return FReply::Handled();
	}
	virtual FReply OnMouseWheel(const FGeometry&, const FPointerEvent& Event) override
	{
		View->Zoom(Event.GetWheelDelta());
		return FReply::Handled();
	}
	virtual int32 OnPaint(const FPaintArgs&, const FGeometry&, const FSlateRect&, FSlateWindowElementList&, int32 Layer, const FWidgetStyle&, bool) const override { return Layer; }
	virtual FVector2D ComputeDesiredSize(float) const override { return FVector2D::ZeroVector; }

private:
	FKitView* View = nullptr;
	TWeakPtr<SWidget> Keys;
};
}

void SKitScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	View = MakeUnique<FKitView>(Screens->GetPawn());
	ChildSlot
	[
		SNew(SOverlay)
		+ SOverlay::Slot().Padding(PanelEnd, 0, 0, 0) [ SNew(SKitTurner, *View, AsShared()).Tag("Kit.View") ]
		+ SOverlay::Slot().HAlign(HAlign_Left).Padding(24) [ SAssignNew(Left, SBox).WidthOverride(PanelEnd - 24) [ Pieces::Panel(Panel(), true) ] ]
		+ SOverlay::Slot().HAlign(HAlign_Fill).VAlign(VAlign_Bottom).Padding(PanelEnd + 24, 24, 24, 24) [ Caption() ]
		+ SOverlay::Slot()
		[
			SNew(SBox).Visibility_Lambda([this] { return Asking.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; })
			[
				Pieces::Question(TAttribute<FText>::CreateLambda([this]
				{
					FString Names;
					constexpr int32 Most = 6;
					for (int32 I = 0; I < FMath::Min(Most, Asking.Num()); ++I) Names += TEXT("\n") + FPaths::GetBaseFilename(Asking[I]);
					if (Asking.Num() > Most) Names += FString::Printf(TEXT("\nand %d more"), Asking.Num() - Most);
					return FText::FromString(FString::Printf(TEXT("%s there already, and not as this kit made %s. Replace %s? %s kept as a backup.\n%s"),
						Asking.Num() == 1 ? TEXT("This blueprint is") : TEXT("These blueprints are"), Asking.Num() == 1 ? TEXT("it") : TEXT("them"), Asking.Num() == 1 ? TEXT("it") : TEXT("them"),
						Asking.Num() == 1 ? TEXT("The old one is") : TEXT("The old ones are"), *Names));
				}), {
					Pieces::Button(INVTEXT("Replace"), Ui::MainButton(), "Kit.Replace", [this] { Save(true); }),
					Pieces::Button(INVTEXT("Cancel"), Ui::Button(), "Kit.KeepOld", [this] { Escape(); })})
			]
		]
	];
	Screens->OnCatalog.AddSPLambda(this, [this]
	{
		Marks->ClearChildren();
		const TSharedRef<SHorizontalBox> All = SNew(SHorizontalBox);
		for (const FScreenDesigner& Designer : Screens->Catalog.Designers)
			All->AddSlot().AutoWidth().Padding(0, 0, 8, 0)
			[
				Pieces::Choice(FText::FromString(FString::Printf(TEXT("Mk.%d, %d m"), Designer.Mark, Designer.Size)), FName(*FString::Printf(TEXT("Kit.Mark.%d"), Designer.Mark)),
					[this, Mark = Designer.Mark] { return Wanted.Mark.Get(Kit.Mark) == Mark; }, [this, Mark = Designer.Mark] { Wish([Mark](FWishes& To) { To.Mark = Mark; }); })
			];
		Marks->AddSlot().AutoHeight() [ All ];
	});
	Screens->OnWorlds.AddSP(this, &SKitScreen::ListFolders);
	Screens->OnAbout.AddSPLambda(this, [this]
	{
		// The straight can get another name later, when it is saved.
		if (Screens->Shown() != EScreen::Kit || Made.bSingle || !Name.Equals(FirstName)) return;
		FirstName = Screens->About.Name;
		// Or there would be a "Straight Turn left 5 short".
		FirstName.RemoveFromEnd(TEXT(" Straight"));
		NameField->SetText(FText::FromString(FirstName));
	});
	Screens->GetPawn().OnReply.AddSP(this, &SKitScreen::Hear);
}

TSharedRef<SWidget> SKitScreen::Panel()
{
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(1) [ Ui::Label(TAttribute<FText>::CreateLambda([this]
				{ return IsRoad() ? INVTEXT("Road kit") : INVTEXT("Railroad kit"); }), Ui::Title, Ui::Text, true) ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
			[
				SNew(SHorizontalBox).Visibility_Lambda([this]
				{
					return !IsMaking() && (IsRoad() || Kit.Straight.Tracks == 2 || Made.bSingle) ? EVisibility::Visible : EVisibility::Collapsed;
				})
				+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 8, 0)
				[ Pieces::Choice(TAttribute<FText>::CreateLambda([this] { return IsRoad() ? INVTEXT("Two-way") : INVTEXT("Dual track"); }), "Kit.Dual", [this] { return !Wanted.bSingle; },
					[this] { if (Wanted.bSingle) Wish([](FWishes& To) { To.bSingle = false; }); }) ]
				+ SHorizontalBox::Slot().AutoWidth()
				[ Pieces::Choice(TAttribute<FText>::CreateLambda([this] { return IsRoad() ? INVTEXT("One-way") : INVTEXT("Single track"); }), "Kit.Single", [this] { return Wanted.bSingle; },
					[this] { if (!Wanted.bSingle) Wish([](FWishes& To) { To.bSingle = true; }); }) ]
			]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
			[
				SNew(STextBlock).Tag("Kit.State").Font(Ui::Font()).ColorAndOpacity(Ui::Accent)
				.Text_Lambda([this] { return bAskSave || Asked == EAsk::Save ? INVTEXT("Saving...") : IsMaking() ? INVTEXT("Making the pieces...") : FText(); })
			]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 4, 0, 0)
		[
			SNew(SBox).Tag("Kit.Straight")
			[
				Note(TAttribute<FText>::CreateLambda([this]
				{
					if (Kit.Pieces.IsEmpty()) return INVTEXT("Open a straight railway or a rectangular road made of level foundations. The original stays as it is.");
					if (IsRoad()) return FText::FromString(FString::Printf(TEXT("%s road, %s m long and %s m wide. The original stays as it is."),
						Made.bSingle ? TEXT("One-way") : TEXT("Two-way"), *FString::SanitizeFloat(Kit.Straight.Length / 100, 0), *FString::SanitizeFloat(Kit.Straight.Width / 100, 0)));
					if (Made.bSingle) return INVTEXT("1 track from the right side of the open straight. The original stays as it is.");
					return FText::FromString(FString::Printf(TEXT("Every piece is made from \"%s\": %s m long, %s m wide, with %s. It stays as it is."), *Screens->About.Name, *FString::SanitizeFloat(FMath::RoundToDouble(Kit.Straight.Length) / 100, 0),
						*FString::SanitizeFloat(FMath::RoundToDouble(Kit.Straight.Width) / 100, 0), *Count(Kit.Straight.Tracks, TEXT("track"), TEXT("tracks")).ToString()));
				}))
			]
		]
		+ SVerticalBox::Slot().AutoHeight() [ SAssignNew(Notes, SVerticalBox).Tag("Kit.Notes") ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 16, 0, 0) [ Wishes() ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 16, 0, 0)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(1)
			[
				SAssignNew(SearchField, SEditableTextBox).Tag("Kit.Search").Style(&Ui::Field()).HintText(INVTEXT("Search the pieces, such as: up left 5")).ClearKeyboardFocusOnCommit(false)
				.OnTextChanged_Lambda([this](const FText& Words) { Search = Words.ToString().TrimStartAndEnd(); ListPieces(); List->ScrollToStart(); if (Search.IsEmpty()) Reveal(); })
			]
			+ SHorizontalBox::Slot().AutoWidth().Padding(8, 0, 8, 0)
			[ AllOrNone("Kit.All", [this] { TArray<FString> Ids; for (const FRow& Each : Rows) Ids.Add(Each.Id); return Ids; }) ]
		]
		+ SVerticalBox::Slot().FillHeight(1).Padding(0, 12, 0, 16) [ SAssignNew(List, SScrollBox).Tag("Kit.List").ScrollBarStyle(&Ui::ScrollBar()) ]
		+ SVerticalBox::Slot().AutoHeight() [ Saving() ];
}

TSharedRef<SWidget> SKitScreen::Wishes()
{
	const auto Line = [](const TCHAR* Words, const TSharedRef<SWidget>& Of)
	{
		return SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(100) [ Ui::Label(FText::FromString(Words)) ] ]
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center) [ Of ];
	};
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight()
		[
			Line(TEXT("Hills"), SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth()
				[
					SNew(SBox).WidthOverride(80) [ Pieces::NumberField("Kit.Slope", [this] { return Wanted.Slope.Get(Kit.Slope); }, [this](double To) { Wish([To](FWishes& Its) { Its.Slope = To; }); }, 2) ]
				]
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 16, 0) [ Ui::Label(INVTEXT("degrees"), Ui::Body, Ui::Muted) ]
				+ SHorizontalBox::Slot().AutoWidth()
				[ Pieces::Choice(INVTEXT("Default slope (14°)"), "Kit.Steepest", [this] { return !Wanted.Slope.IsSet(); }, [this] { Wish([](FWishes& Its) { Its.Slope.Reset(); }); }) ])
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[
			Line(TEXT("Turns"), SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().FillWidth(1)
				[
					SNew(SEditableTextBox).Tag("Kit.Turns").Style(&Ui::Field()).SelectAllTextWhenFocused(true).ClearKeyboardFocusOnCommit(false)
					.Text_Lambda([this] { return Wanted.Turns.IsEmpty() ? FText::FromString(UsualTurns) : FText::FromString(FString::JoinBy(Wanted.Turns, TEXT(", "), [](double Each) { return FString::SanitizeFloat(Each, 0); })); })
					.OnTextCommitted_Lambda([this](const FText& Typed, ETextCommit::Type How)
					{
						if (How == ETextCommit::OnCleared) return;
						TArray<FString> Words;
						Typed.ToString().Replace(TEXT(","), TEXT(" ")).ParseIntoArrayWS(Words);
						TArray<double> Turns;
						for (const FString& Word : Words)
							if (const double Its = Word.IsNumeric() ? FCString::Atod(*Word) : 0; Its > 0) Turns.AddUnique(Its);
						Turns.Sort();
						if (Turns == TArray<double>{1, 2, 3, 4, 5, 10, 15}) Turns.Empty();
						if (Turns != Wanted.Turns) Wish([&Turns](FWishes& Its) { Its.Turns = Turns; });
					})
				]
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 0, 0) [ Ui::Label(INVTEXT("degrees"), Ui::Body, Ui::Muted) ])
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0) [ Line(TEXT("Designer"), SAssignNew(Marks, SVerticalBox)) ];
}

TSharedRef<SWidget> SKitScreen::Saving()
{
	const TSharedRef<SButton> SaveButton = Pieces::Button(TAttribute<FText>::CreateLambda([this] { return FText::Format(INVTEXT("Save {0}"), Count(Ticked.Num(), TEXT("blueprint"), TEXT("blueprints"))); }), Ui::MainButton(), "Kit.Save", [this] { ControlS(); });
	SaveButton->SetEnabled(TAttribute<bool>::CreateLambda([this] { return CanSave(); }));
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight() [ SAssignNew(FolderChoices, SWrapBox).Tag("Kit.World").UseAllottedSize(true) ]
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ SNew(SBox).WidthOverride(100) [ Ui::Label(INVTEXT("Name")) ] ]
			+ SHorizontalBox::Slot().FillWidth(1)
			[
				SAssignNew(NameField, SEditableTextBox).Tag("Kit.Name").Style(&Ui::Field()).SelectAllTextWhenFocused(true).ClearKeyboardFocusOnCommit(false)
				.OnTextChanged_Lambda([this](const FText& Words) { Name = Words.ToString(); })
			]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(100, 4, 0, 0)
		[
			SNew(STextBlock).Tag("Kit.NameSays").Font(Ui::Font(Ui::Small)).AutoWrapText(true)
			.Text_Lambda([this]
			{
				if (const FString Problem = NameProblem(); !Problem.IsEmpty()) return FText::FromString(Problem);
				const FScreenKitPiece* First = Piece(Shown);
				return First ? FText::FromString(FString::Printf(TEXT("Such as \"%s %s\""), *FileName(), *First->Name)) : FText();
			})
			.ColorAndOpacity_Lambda([this] { return FSlateColor(NameProblem().IsEmpty() ? Ui::Muted : Ui::Blocked); })
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 12, 0, 0) [ SNew(SBlueprintMessage, *Screens, EScreen::Kit).Tag("Kit.Message") ]
		+ SVerticalBox::Slot().AutoHeight()
		[
			SNew(SHorizontalBox).Visibility_Lambda([this] { return Said.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; })
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
			[
				SNew(STextBlock).Tag("Kit.Said").Font(Ui::Font()).ColorAndOpacity(Ui::Text).AutoWrapText(true)
				.Text_Lambda([this] { return Said; })
			]
			+ SHorizontalBox::Slot().AutoWidth().Padding(8, 0, 0, 0)
			[ Pieces::Button(INVTEXT("Try them together"), Ui::Button(), "Kit.Area", [this] { Screens->ReplaceFromHere([this] { Screens->GetPawn().Ask(TEXT("area")); }); }) ]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 12, 0, 0)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth() [ Pieces::Button(INVTEXT("Back to the straight"), Ui::Button(), "Kit.Back", [this] { Search.Empty(); SearchField->SetText(FText()); Escape(); }) ]
			+ SHorizontalBox::Slot().FillWidth(1).Padding(8, 0, 0, 0) [ SaveButton ]
		];
}

TSharedRef<SWidget> SKitScreen::Caption()
{
	const auto Its = [this](TFunction<FText(const FScreenKitPiece&)> Words)
	{
		return TAttribute<FText>::CreateLambda([this, Words = MoveTemp(Words)]
		{
			const FScreenKitPiece* Now = Piece(Shown);
			return Now ? Words(*Now) : FText();
		});
	};
	return SNew(SBox).HAlign(HAlign_Center).Visibility_Lambda([this] { return Piece(Shown) ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed; })
	[
		SNew(SBox).Tag("Kit.Caption").MaxDesiredWidth(900).MinDesiredWidth(560)
		[
			SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Panel).Padding(FMargin(24, 16))
			[
				SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(SHorizontalBox)
					+ SHorizontalBox::Slot().FillWidth(1) [ Ui::Label(Its([](const FScreenKitPiece& Now) { return FText::FromString(Now.Name); }), Ui::Heading, Ui::Text, true) ]
					+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
					[ Ui::Label(Its([this](const FScreenKitPiece& Now) { return !CanBeMade(Now) ? FText() : bAskPiece || Asked == EAsk::Piece ? INVTEXT("Drawing...") : Count(Now.Parts, TEXT("part"), TEXT("parts")); }), Ui::Body, Ui::Muted) ]
				]
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(STextBlock).Font(Ui::Font()).AutoWrapText(true)
					.Text(Its([](const FScreenKitPiece& Now) { return FText::FromString(Now.Message); }))
					.ColorAndOpacity_Lambda([this] { const FScreenKitPiece* Now = Piece(Shown); return FSlateColor(Now && !CanBeMade(*Now) ? Ui::Blocked : Ui::Warning); })
					.Visibility_Lambda([this] { const FScreenKitPiece* Now = Piece(Shown); return Now && !Now->Message.IsEmpty() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
				]
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(STextBlock).Font(Ui::Font()).ColorAndOpacity(Ui::Text).AutoWrapText(true)
					.Text(Its([](const FScreenKitPiece& Now) { return FText::FromString(Now.Aim); }))
					.Visibility_Lambda([this] { const FScreenKitPiece* Now = Piece(Shown); return Now && !Now->Aim.IsEmpty() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
				]
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(STextBlock).Font(Ui::Font()).ColorAndOpacity(Ui::Muted).AutoWrapText(true)
					.Text(Its([this](const FScreenKitPiece& Now)
					{
						const FScreenKitPiece* Same = Piece(Now.Same);
						return Same ? FText::FromString(FString::Printf(TEXT("It is the same as \"%s\", turned round. One of the two is enough."), *Same->Name)) : FText();
					}))
					.Visibility_Lambda([this] { const FScreenKitPiece* Now = Piece(Shown); return Now && Piece(Now->Same) ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
				]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0) [ SAssignNew(Cost, SWrapBox).UseAllottedSize(true) ]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 4, 0, 0)
				[ Ui::Label(INVTEXT("Drag to turn it, wheel to come closer. The arrow keys go through the pieces, and Space ticks them."), Ui::Small, Ui::Muted) ]
			]
		]
	];
}

void SKitScreen::Open()
{
	bAskKit = true;
	Said = FText();
	if (!bFolderChosen) Folder = FPaths::GetPath(Screens->GetPawn().SavePath);
	View->Open();
	Screens->AskWorlds();
}

void SKitScreen::Close()
{
	View->Close();
	bAskKit = bAskPiece = bAskSave = false;
	Asking.Empty();
	// It was read in here, and would be news to the screen of the player.
	if (FString& Message = Screens->GetPawn().Message; Message.Equals(Failure)) Message.Empty();
}

void SKitScreen::Tick(const FGeometry& Geometry, double Now, float DeltaSeconds)
{
	SBlueprintScreen::Tick(Geometry, Now, DeltaSeconds);
	const float Wide = Geometry.GetAbsoluteSize().X;
	if (Wide > 0) View->Look((Left->GetTickSpaceGeometry().GetAbsolutePositionAtCoordinates(FVector2f(1, 0)).X - Geometry.GetAbsolutePosition().X) / Wide, DeltaSeconds);

	ADesignerPawn& Pawn = Screens->GetPawn();
	// Then the next answer is the one to what is asked here.
	if (Pawn.AnswersDue() > 0) return;
	if (bAskKit)
	{
		bAskKit = false;
		Asked = EAsk::Kit;
		Sent = Wanted;
		Pawn.Ask(TEXT("kit"), [this](FJsonObject& Request)
		{
			if (Wanted.Slope) Request.SetNumberField(TEXT("slope"), *Wanted.Slope);
			if (Wanted.Mark) Request.SetNumberField(TEXT("mark"), *Wanted.Mark);
			if (Wanted.bSingle) Request.SetBoolField(IsRoad() ? TEXT("oneWay") : TEXT("singleTrack"), true);
			if (Wanted.Turns.IsEmpty()) return;
			TArray<TSharedPtr<FJsonValue>> Turns;
			for (const double Each : Wanted.Turns) Turns.Add(MakeShared<FJsonValueNumber>(Each));
			Request.SetArrayField(TEXT("turns"), Turns);
		});
	}
	else if (bAskSave)
	{
		bAskSave = false;
		Asked = EAsk::Save;
		Pawn.Ask(TEXT("saveKit"), [this](FJsonObject& Request)
		{
			Request.SetStringField(TEXT("folder"), Folder);
			Request.SetStringField(TEXT("name"), FileName());
			Request.SetBoolField(TEXT("replace"), bReplaces);
			TArray<TSharedPtr<FJsonValue>> Ids;
			for (const FScreenKitPiece& Each : Kit.Pieces)
				if (Ticked.Contains(Each.Id)) Ids.Add(MakeShared<FJsonValueString>(Each.Id));
			Request.SetArrayField(TEXT("ids"), Ids);
		});
	}
	else if (bAskPiece)
	{
		bAskPiece = false;
		Asked = EAsk::Piece;
		Pawn.Ask(TEXT("kitPiece"), [this](FJsonObject& Request) { Request.SetStringField(TEXT("id"), Shown); });
	}
}

void SKitScreen::Hear(const FJsonObject& Reply)
{
	const FString Is = Reply.GetStringField(TEXT("is"));
	const EAsk Answered = Asked;
	Asked = EAsk::None;
	if (Is == TEXT("opened"))
	{
		// All this belongs to the blueprint that was open before.
		Kit = {};
		Made = Sent = Wanted = {};
		Ticked.Empty();
		Chosen.Empty();
		OtherChosen.Empty();
		OtherName.Reset();
		Shown.Empty();
		Unfolded.Empty();
		SearchField->SetText(FText());
		bFolderChosen = false;
		FirstName.Empty();
		NameField->SetText(FText());
		ListPieces();
	}
	else if (Is == TEXT("kit"))
	{
		Kit = {};
		FJsonObjectConverter::JsonObjectToUStruct(MakeShared<FJsonObject>(Reply), &Kit);
		if (Sent.bSingle != Made.bSingle)
		{
			Swap(Chosen, OtherChosen);
			FString Next = FileName();
			if (OtherName.IsSet()) Next = OtherName.GetValue();
			else if (IsRoad()) Next += TEXT(" One-way");
			else if (Next.RemoveFromEnd(TEXT("-DBL"))) Next += TEXT("-SGL");
			else Next += TEXT(" Single");
			OtherName = Name;
			NameField->SetText(FText::FromString(Next));
			SearchField->SetText(FText());
			Shown.Empty();
		}
		Made = Sent;
		Ticked.Empty();
		for (const FScreenKitPiece& Each : Kit.Pieces)
		{
			const bool* Mine = Chosen.Find(Each.Id);
			// Of two that are the same, one is enough.
			if (CanBeMade(Each) && (Mine ? *Mine : Each.Same.IsEmpty())) Ticked.Add(Each.Id);
		}
		ListPieces();
		if (Piece(Shown)) Choose(Shown);
		else
		{
			const FScreenKitPiece* First = Kit.Pieces.FindByPredicate(CanBeMade);
			Choose(First ? First->Id : FString());
			Reveal();
		}
	}
	else if (Is == TEXT("kitPiece"))
	{
		// The player may have gone on to the next one, but has seen none of them if none is ever shown.
		View->Show(Reply);
	}
	else if (Is == TEXT("kitSaved"))
	{
		TArray<FString> Paths;
		Reply.TryGetStringArrayField(TEXT("exists"), Asking);
		Reply.TryGetStringArrayField(TEXT("paths"), Paths);
		if (Asking.IsEmpty()) Said = FText::FromString(FString::Printf(TEXT("Saved %s in \"%s\"."), *Count(Paths.Num(), TEXT("blueprint"), TEXT("blueprints")).ToString(), *FPaths::GetCleanFilename(Folder)));
		else if (Screens->Shown() != EScreen::Kit) Asking.Empty();
		else FocusSoon();
	}
	else if (Is == TEXT("failed"))
	{
		if (Answered != EAsk::None) Failure = Screens->GetPawn().Message;
		if (Answered == EAsk::Kit)
		{
			// Back to what could be made, but for what was changed since then.
			const auto Undo = [](auto& Now, const auto& Failed, const auto& Before) { if (Now == Failed) Now = Before; };
			Undo(Wanted.Slope, Sent.Slope, Made.Slope);
			Undo(Wanted.Mark, Sent.Mark, Made.Mark);
			Undo(Wanted.bSingle, Sent.bSingle, Made.bSingle);
			Undo(Wanted.Turns, Sent.Turns, Made.Turns);
			bAskSave = false;
		}
	}
	else Asked = Answered;
}

void SKitScreen::Wish(TFunctionRef<void(FWishes&)> Change)
{
	Change(Wanted);
	bAskSave = false;
	Said = FText();
	bAskKit = true;
}

const FScreenKitPiece* SKitScreen::Piece(const FString& Id) const
{
	return Id.IsEmpty() ? nullptr : Kit.Pieces.FindByPredicate([&Id](const FScreenKitPiece& Each) { return Each.Id == Id; });
}

void SKitScreen::ListPieces()
{
	Notes->ClearChildren();
	for (const FScreenKitNote& Each : Kit.Notes) Notes->AddSlot().AutoHeight().Padding(0, 4, 0, 0) [ Note(FText::FromString(Each.Message), Each.Severity == TEXT("blocked") ? Ui::Blocked : Ui::Warning) ];

	TArray<FString> Words;
	Search.ParseIntoArrayWS(Words);
	// "5" isn't meant to find the 15.
	const auto IsFound = [&Words](const FString& Name) { return Algo::AllOf(Words, [Its = TEXT(" ") + Name](const FString& Word) { return Its.Contains(TEXT(" ") + Word); }); };
	const float Offset = List->GetScrollOffset();
	List->ClearChildren();
	Rows.Empty();
	int32 Line = 0;
	for (const FString& Group : Kit.Groups)
	{
		TArray<FString> Ids;
		int32 Slot = 0;
		const TSharedRef<SUniformGridPanel> Grid = SNew(SUniformGridPanel).SlotPadding(FMargin(0, 0, 8, 4));
		for (const FScreenKitPiece& Each : Kit.Pieces)
		{
			if (Each.Group != Group || !IsFound(Each.Name)) continue;
			Ids.Add(Each.Id);
			const TSharedRef<SWidget> Its = Row(Each);
			Grid->AddSlot(Slot % 2, Slot / 2) [ Its ];
			Rows.Add({Each.Id, Line + Slot / 2, Slot % 2, Its});
			++Slot;
		}
		if (Slot == 0) continue;
		Line += (Slot + 1) / 2;
		const auto IsOpen = [this, Group] { return !Search.IsEmpty() || Unfolded.Contains(Group); };
		Grid->SetVisibility(TAttribute<EVisibility>::CreateLambda([IsOpen] { return IsOpen() ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed; }));
		const auto On = [this, Ids] { return Ids.FilterByPredicate([this](const FString& Id) { return Ticked.Contains(Id); }).Num(); };
		List->AddSlot().Padding(0, List->GetChildren()->Num() == 0 ? 0 : 8, 0, 4)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
			[
				SNew(SButton).Tag(FName(*(TEXT("Kit.Group.") + Group))).ButtonStyle(&Ui::FlatButton()).ContentPadding(FMargin(8, 4)).IsFocusable(false).HAlign(HAlign_Left)
				.OnClicked_Lambda([this, Group]
				{
					if (!Unfolded.Remove(Group)) Unfolded.Add(Group);
					return FReply::Handled().SetUserFocus(AsShared());
				})
				[
					SNew(SHorizontalBox)
					+ SHorizontalBox::Slot().AutoWidth() [ SNew(SBox).WidthOverride(20) [ Ui::Label(TAttribute<FText>::CreateLambda([IsOpen] { return IsOpen() ? INVTEXT("-") : INVTEXT("+"); }), Ui::Heading, Ui::Accent, true) ] ]
					+ SHorizontalBox::Slot().AutoWidth() [ Ui::Label(FText::FromString(Group), Ui::Heading, Ui::Text, true) ]
				]
			]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 12, 0)
			[ Ui::Label(TAttribute<FText>::CreateLambda([On, Slot] { return FText::FromString(FString::Printf(TEXT("%d of %d"), On(), Slot)); }), Ui::Body, Ui::Muted) ]
			+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 8, 0) [ AllOrNone(FName(*(TEXT("Kit.All.") + Group)), [Ids] { return Ids; }) ]
		];
		List->AddSlot() [ Grid ];
	}
	if (Rows.IsEmpty() && !Kit.Pieces.IsEmpty()) List->AddSlot() [ Ui::Label(INVTEXT("No piece is called that."), Ui::Body, Ui::Muted) ];
	List->SetScrollOffset(Offset);
}

TSharedRef<SWidget> SKitScreen::AllOrNone(FName Called, TFunction<TArray<FString>()> Ids)
{
	const auto AreAll = [this, Ids]
	{
		return Algo::AllOf(Ids(), [this](const FString& Id) { const FScreenKitPiece* Its = Piece(Id); return Ticked.Contains(Id) || !Its || !CanBeMade(*Its); });
	};
	return Pieces::Button(TAttribute<FText>::CreateLambda([AreAll] { return AreAll() ? INVTEXT("None") : INVTEXT("All"); }), Ui::Button(), Called, [this, AreAll, Ids]
	{
		const bool bAll = !AreAll();
		for (const FString& Each : Ids()) SetTicked(Each, bAll);
	});
}

TSharedRef<SWidget> SKitScreen::Row(const FScreenKitPiece& Its)
{
	const FString Id = Its.Id;
	const bool bCan = CanBeMade(Its);
	const auto Shows = [](TFunction<bool()> Is) { return TAttribute<EVisibility>::CreateLambda([Is = MoveTemp(Is)] { return Is() ? EVisibility::HitTestInvisible : EVisibility::Hidden; }); };
	const TSharedRef<SButton> Box = SNew(SButton).Tag(FName(*(TEXT("Kit.Tick.") + Id))).ButtonStyle(&Ui::FlatButton()).ContentPadding(8).HAlign(HAlign_Center).VAlign(VAlign_Center).IsFocusable(false).IsEnabled(bCan)
		.OnClicked_Lambda([this, Id] { SetTicked(Id, !Ticked.Contains(Id)); return FReply::Handled().SetUserFocus(AsShared()); })
		[
			SNew(SBox).WidthOverride(18).HeightOverride(18)
			[
				SNew(SOverlay)
				+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Edge(false)) ]
				+ SOverlay::Slot().Padding(4) [ SNew(SImage).Image(Ui::Box()).ColorAndOpacity(Ui::Accent).Visibility(Shows([this, Id] { return Ticked.Contains(Id); })) ]
			]
		];
	const TSharedRef<STextBlock> Called = Ui::Label(FText::FromString(Its.Name), Ui::Body, bCan ? Ui::Text : Ui::Muted);
	Called->SetOverflowPolicy(ETextOverflowPolicy::Ellipsis);
	const TSharedRef<SWidget> Words = SNew(SButton).Tag(FName(*(TEXT("Kit.Piece.") + Id))).ButtonStyle(&Ui::FlatButton()).ContentPadding(FMargin(4, 8, 8, 8)).IsFocusable(false).HAlign(HAlign_Fill).VAlign(VAlign_Center)
		.OnClicked_Lambda([this, Id] { Choose(Id); return FReply::Handled().SetUserFocus(AsShared()); })
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 8, 0)
			[
				SNew(SBox).WidthOverride(24).HeightOverride(24)
				[ bCan ? Pieces::Picture(Screens->Pictures, {Its.Name, Its.Icon, Its.Color, {}, {}}, 24) : SNullWidget::NullWidget ]
			]
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center) [ Called ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(4, 0, 0, 0)
			[ Ui::Label(!bCan ? INVTEXT("not possible") : FName(*Its.State) == Changed ? INVTEXT("note") : FText(), Ui::Small, bCan ? Ui::Warning : Ui::Blocked) ]
		];
	return SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().AutoWidth() [ Box ]
			+ SHorizontalBox::Slot().FillWidth(1) [ Words ]
		]
		+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Edge()).Visibility(Shows([this, Id] { return Shown == Id; })) ];
}

void SKitScreen::Choose(const FString& Id)
{
	Shown = Id;
	Cost->ClearChildren();
	const FScreenKitPiece* Now = Piece(Id);
	bAskPiece = Now && CanBeMade(*Now);
	if (!bAskPiece) View->Clear();
	if (!Now) return;
	for (const FScreenCost& Each : Now->Cost)
	{
		const FScreenItem* Item = Screens->Catalog.Items.Find(Each.ItemPath);
		Cost->AddSlot().Padding(0, 0, 16, 4)
		[
			SNew(SHorizontalBox).ToolTip(Ui::Tip(FText::FromString(Item ? Item->Name : FPaths::GetExtension(Each.ItemPath))))
			+ SHorizontalBox::Slot().AutoWidth() [ SNew(SBox).WidthOverride(28).HeightOverride(28) [ SNew(SImage).Image(Screens->Pictures->Texture(Item ? Item->Icon : FString())) ] ]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(4, 0, 0, 0) [ Ui::Label(FText::AsNumber(Each.Amount)) ]
		];
	}
}

void SKitScreen::Reveal()
{
	if (const FScreenKitPiece* Now = Piece(Shown)) Unfolded.Add(Now->Group);
	if (const FRow* Its = Rows.FindByPredicate([this](const FRow& Each) { return Each.Id == Shown; })) List->ScrollDescendantIntoView(Its->Widget);
}

void SKitScreen::SetTicked(const FString& Id, bool bOn)
{
	const FScreenKitPiece* Its = Piece(Id);
	if (!Its || !CanBeMade(*Its)) return;
	Chosen.Add(Id, bOn);
	if (bOn) Ticked.Add(Id);
	else Ticked.Remove(Id);
}

FReply SKitScreen::OnKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
	// Not what a field leaves over.
	if (!HasKeyboardFocus() || !Asking.IsEmpty()) return FReply::Unhandled();
	const FKey Key = Event.GetKey();
	const int32 Lines = Key == EKeys::Down ? 1 : Key == EKeys::Up ? -1 : 0, Step = Key == EKeys::Right ? 1 : Key == EKeys::Left ? -1 : 0;
	if ((Lines != 0 || Step != 0) && !Rows.IsEmpty())
	{
		// What is shown may not be among those that the search found.
		int32 At = Rows.IndexOfByPredicate([this](const FRow& Each) { return Each.Id == Shown; });
		if (At == INDEX_NONE) At = 0;
		else if (Step != 0) At += Step;
		else
		{
			const FRow& Now = Rows[At];
			// Some lines have only one.
			const int32 Next = Rows.IndexOfByPredicate([&](const FRow& Each) { return Each.Line == Now.Line + Lines && Each.Column == Now.Column; });
			At = Next != INDEX_NONE ? Next : Rows.IndexOfByPredicate([&](const FRow& Each) { return Each.Line == Now.Line + Lines; });
		}
		if (!Rows.IsValidIndex(At)) return FReply::Handled();
		Choose(Rows[At].Id);
		Reveal();
		return FReply::Handled();
	}
	if (Key != EKeys::SpaceBar) return FReply::Unhandled();
	if (!Event.IsRepeat()) SetTicked(Shown, !Ticked.Contains(Shown));
	return FReply::Handled();
}

void SKitScreen::ListFolders()
{
	const TArray<FString> All = Pieces::Folders(Screens->Worlds, Folder);
	FolderChoices->ClearChildren();
	for (const FString& Each : All)
		FolderChoices->AddSlot().Padding(0, 0, 8, 8)
		[ Pieces::Choice(FText::FromString(FPaths::GetCleanFilename(Each)), FName(*(TEXT("Kit.World.") + FPaths::GetCleanFilename(Each))), [this, Each] { return Folder == Each; }, [this, Each] { Folder = Each; bFolderChosen = true; }) ];
}

FString SKitScreen::NameProblem() const
{
	// The longest piece decides.
	int32 Longest = 0;
	for (const FScreenKitPiece& Each : Kit.Pieces) Longest = FMath::Max(Longest, Each.Name.Len());
	return Pieces::NameProblem(FileName(), FString(), Folder.Len() + 1 + FileName().Len() + 1 + Longest + 4);
}

bool SKitScreen::CanSave() const
{
	return !IsMaking() && !Ticked.IsEmpty() && !Folder.IsEmpty() && Asking.IsEmpty() && !bAskSave && Asked != EAsk::Save && NameProblem().IsEmpty();
}

void SKitScreen::Save(bool bReplace)
{
	Asking.Empty();
	Said = FText();
	bAskSave = true;
	bReplaces = bReplace;
}

void SKitScreen::ControlS()
{
	// A field that is still being typed in hands over its words only when it loses the keyboard.
	FSlateApplication::Get().SetKeyboardFocus(AsShared());
	if (CanSave()) Save(false);
}

void SKitScreen::Escape()
{
	if (!Asking.IsEmpty()) Asking.Empty();
	// The answer may be a question, which would be lost in the room.
	// As in the build menu, a search goes first.
	else if (!Search.IsEmpty()) SearchField->SetText(FText());
	else if ((!bAskSave && Asked != EAsk::Save) || !Screens->GetPawn().IsHelperRunning()) Screens->Show(EScreen::None);
}
