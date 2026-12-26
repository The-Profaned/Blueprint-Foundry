#include "SMachineScreen.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "SBlueprintPieces.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SSlider.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
const TCHAR* const Shard = TEXT("/Game/FactoryGame/Resource/Environment/Crystal/Desc_CrystalShard.Desc_CrystalShard_C");
const TCHAR* const Sloop = TEXT("/Game/FactoryGame/Prototype/WAT/Desc_WAT1.Desc_WAT1_C");
/** What the game's class data says about shards. The helper puts in as many as the speed needs. */
constexpr int32 ShardSockets = 3;
constexpr double PercentPerShard = 50, LeastPercent = 1;

int32 ShardsFor(double Percent)
{
	return FMath::Max(0, FMath::CeilToInt32((Percent - 100) / PercentPerShard));
}

/** The game keeps four digits of a clock speed. */
FText Number(double Value)
{
	FNumberFormattingOptions Options;
	Options.MaximumFractionalDigits = 4;
	Options.UseGrouping = false;
	return FText::AsNumber(Value, &Options);
}

FText Rounded(double Value)
{
	FNumberFormattingOptions Options;
	Options.MaximumFractionalDigits = 2;
	return FText::AsNumber(Value, &Options);
}

TSharedRef<STextBlock> Head(const TCHAR* Words)
{
	return Ui::Label(FText::FromString(Words), Ui::Heading, Ui::Text, true);
}

EVisibility When(bool bShown)
{
	return bShown ? EVisibility::Visible : EVisibility::Collapsed;
}
}

void SMachineScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	Screens = &InScreens.Get();
	const TAttribute<FHandItem> Part = TAttribute<FHandItem>::CreateLambda([this] { return FHandItem{Machine().Type, false}; });
	const auto Settings = [this](const FText& Words, FName Called, void (FDesignerScreens::* Do)())
	{
		const TSharedRef<SButton> Button = Pieces::Button(Words, Ui::Button(), Called, [this, Do]
		{
			// A number that is still being typed counts first.
			FSlateApplication::Get().SetKeyboardFocus(AsShared(), EFocusCause::Mouse);
			(Screens->*Do)();
		});
		Button->SetVisibility(TAttribute<EVisibility>::CreateLambda([this] { return When(Machine().CanCopy); }));
		return Button;
	};
	const TSharedRef<SButton> Paste = Settings(INVTEXT("Paste"), "Machine.Paste", &FDesignerScreens::PasteSettings);
	Paste->SetEnabled(TAttribute<bool>::CreateLambda([this] { return Machine().CanPaste; }));
	ChildSlot
	[
		SNew(SBorder).BorderImage(Pieces::Fill()).BorderBackgroundColor(Ui::Shade).HAlign(HAlign_Center).VAlign(VAlign_Center)
		[
			SNew(SBox).WidthOverride(1160).HeightOverride(820)
			[
				Pieces::Panel(SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight()
					[
						SNew(SHorizontalBox)
						+ SHorizontalBox::Slot().AutoWidth() [ Screens->Picture(Part, 64) ]
						+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(16, 0)
						[
							SNew(SVerticalBox)
							+ SVerticalBox::Slot().AutoHeight()
							[
								SNew(STextBlock).Tag("Machine.Name").Font(Ui::Font(Ui::Title, true)).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
								.Text_Lambda([this] { return FText::FromString(Machine().Name); })
							]
							+ SVerticalBox::Slot().AutoHeight()
							[
								SNew(STextBlock).Tag("Machine.Power").Font(Ui::Font()).ColorAndOpacity(Ui::Muted)
								.Text_Lambda([this]
								{
									const FScreenPower& Power = Machine().Power;
									FNumberFormattingOptions Options;
									Options.MaximumFractionalDigits = 2;
									const auto Mw = [&Options](double Value) { return FText::AsNumber(Value, &Options); };
									if (Power.Max > 0) return FText::Format(INVTEXT("Uses {0} to {1} MW"), Mw(Power.Min), Mw(Power.Max));
									if (Power.Production > 0) return FText::Format(INVTEXT("Makes {0} MW"), Mw(Power.Production));
									return Power.Use > 0 ? FText::Format(INVTEXT("Uses {0} MW"), Mw(Power.Use)) : FText();
								})
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top).Padding(0, 0, 24, 0)
						[
							SNew(SHorizontalBox).Visibility_Lambda([this] { return When(Machine().HasStandby()); })
							+ SHorizontalBox::Slot().AutoWidth().Padding(0, 0, 8, 0)
							[ Pieces::Choice(INVTEXT("Running"), "Machine.Paused.0", [this] { return !Machine().IsPaused(); }, [this] { Pause(false); }) ]
							+ SHorizontalBox::Slot().AutoWidth()
							[ Pieces::Choice(INVTEXT("Standby"), "Machine.Paused.1", [this] { return Machine().IsPaused(); }, [this] { Pause(true); }) ]
						]
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top).Padding(0, 0, 8, 0) [ Settings(INVTEXT("Copy settings"), "Machine.Copy", &FDesignerScreens::CopySettings) ]
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top).Padding(0, 0, 24, 0) [ Paste ]
						+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top) [ Pieces::Button(INVTEXT("Done"), Ui::MainButton(), "Machine.Done", [this] { Screens->Show(EScreen::None); }) ]
					]
					+ SVerticalBox::Slot().FillHeight(1).Padding(0, 24, 0, 0)
					[
						SNew(SHorizontalBox)
						+ SHorizontalBox::Slot().AutoWidth()
						[
							SNew(SBox).WidthOverride(440).Padding(FMargin(0, 0, 32, 0)).Visibility_Lambda([this] { return When(!Machine().Recipes.IsEmpty()); }) [ Recipes() ]
						]
						+ SHorizontalBox::Slot().FillWidth(1)
						[
							SNew(SVerticalBox)
							+ SVerticalBox::Slot().FillHeight(1) [ SNew(SBox).Visibility_Lambda([this] { return When(!Machine().Recipes.IsEmpty() || !Machine().Fuels.IsEmpty()); }) [ Work() ] ]
							+ SVerticalBox::Slot().AutoHeight() [ SNew(SBox).Visibility_Lambda([this] { return When(Machine().Clock.MaxPercent > 0); }) [ Speed() ] ]
							+ SVerticalBox::Slot().AutoHeight().Padding(0, 16, 0, 0)
							[
								SNew(STextBlock).Tag("Machine.Notes").Font(Ui::Font()).ColorAndOpacity(Ui::Warning).AutoWrapText(true)
								.Text_Lambda([this] { return FText::FromString(Notes); })
								.Visibility_Lambda([this] { return When(!Notes.IsEmpty()); })
							]
							+ SVerticalBox::Slot().AutoHeight() [ SNew(SBlueprintMessage, *Screens, EScreen::Machine).Tag("Machine.Message") ]
						]
					])
			]
		]
	];
	Screens->OnCatalog.AddSP(this, &SMachineScreen::Fill);
}

TSharedRef<SWidget> SMachineScreen::Recipes()
{
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight() [ Head(TEXT("Recipe")) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8)
		[
			SAssignNew(SearchField, SEditableTextBox).Tag("Machine.Search").Style(&Ui::Field()).HintText(INVTEXT("Search recipes and items")).ClearKeyboardFocusOnCommit(false)
			.OnTextChanged_Lambda([this](const FText& To)
			{
				Words = To.ToString();
				ListRecipes();
			})
		]
		+ SVerticalBox::Slot().FillHeight(1)
		[
			SAssignNew(RecipeScroll, SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
			+ SScrollBox::Slot() [ SAssignNew(RecipeRows, SVerticalBox) ]
		];
}

TSharedRef<SWidget> SMachineScreen::Work()
{
	return SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
		+ SScrollBox::Slot() [ SAssignNew(WorkRows, SVerticalBox) ];
}

TSharedRef<SWidget> SMachineScreen::Speed()
{
	const auto CanOverclock = [this] { return When(Machine().Clock.CanOverclock); };
	const TSharedRef<SHorizontalBox> Shards = SNew(SHorizontalBox);
	for (int32 I = 0; I < ShardSockets; ++I)
	{
		Shards->AddSlot().AutoWidth().Padding(0, 0, 8, 0)
		[
			// A full one is taken out again, which leaves the speed that the others allow.
			Socket(FName(*FString::Printf(TEXT("Machine.Shard.%d"), I + 1)), Shard, [this, I] { return ShardsFor(Percent) > I; },
				[this, I] { SetPercent(100 + PercentPerShard * (ShardsFor(Percent) > I ? I : I + 1)); })
		];
	}
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight() [ Head(TEXT("Clock speed")) ]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(0, 0, 16, 0)
			[
				SNew(SBox).HeightOverride(32)
				[
					SNew(SOverlay)
					+ SOverlay::Slot().VAlign(VAlign_Center).Padding(5, 0) [ SNew(SBox).HeightOverride(6) [ SNew(SImage).Image(Ui::Box()).ColorAndOpacity(Ui::Line) ] ]
					+ SOverlay::Slot()
					[
						SNew(SSlider).Tag("Machine.Slider").Style(&Pieces::Slider()).IsFocusable(false)
						.Value_Lambda([this] { return float((Percent - LeastPercent) / FMath::Max(Machine().Clock.MaxPercent - LeastPercent, 1.0)); })
						.OnValueChanged_Lambda([this](float To) { Percent = FMath::RoundToDouble(LeastPercent + To * (Machine().Clock.MaxPercent - LeastPercent)); })
						.OnMouseCaptureEnd_Lambda([this] { SetPercent(Percent); })
					]
				]
			]
			+ SHorizontalBox::Slot().AutoWidth()
			[ NumberField("Machine.Percent", [this] { return Percent; }, [this](double To) { SetPercent(To); }, INVTEXT("%")) ]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 8, 0, 0)
		[
			// The same speed, asked for by what comes out.
			SNew(SHorizontalBox).Visibility_Lambda([this] { return When(Chosen() && !Chosen()->Products.IsEmpty()); })
			+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(0, 0, 16, 0)
			[
				SNew(STextBlock).Font(Ui::Font()).ColorAndOpacity(Ui::Muted).Justification(ETextJustify::Right).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
				.Text_Lambda([this]
				{
					const FScreenRecipe* Recipe = Chosen();
					return Recipe && !Recipe->Products.IsEmpty() ? FText::FromString(Recipe->Products[0].Name) : FText();
				})
			]
			+ SHorizontalBox::Slot().AutoWidth()
			[
				NumberField("Machine.Rate",
					[this]
					{
						const FScreenRecipe* Recipe = Chosen();
						return Recipe && !Recipe->Products.IsEmpty() ? Recipe->Products[0].PerMinute * Percent / Machine().Clock.Percent : 0;
					},
					[this](double To)
					{
						const FScreenRecipe* Recipe = Chosen();
						if (Recipe && !Recipe->Products.IsEmpty() && Recipe->Products[0].PerMinute > 0) SetPercent(To / Recipe->Products[0].PerMinute * Machine().Clock.Percent);
					}, INVTEXT("per min"))
			]
		]
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 0)
		[
			SNew(SHorizontalBox).Visibility_Lambda(CanOverclock)
			+ SHorizontalBox::Slot().FillWidth(1)
			[
				SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight() [ Head(TEXT("Power Shards")) ]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 8) [ Shards ]
				+ SVerticalBox::Slot().AutoHeight() [ Ui::Label(INVTEXT("One for each 50% above 100%"), Ui::Small, Ui::Muted) ]
			]
			+ SHorizontalBox::Slot().FillWidth(1)
			[
				SNew(SVerticalBox).Visibility_Lambda([this] { return When(Machine().Clock.MaxSloops > 0); })
				+ SVerticalBox::Slot().AutoHeight() [ Head(TEXT("Somersloops")) ]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 8) [ SAssignNew(SloopRow, SHorizontalBox) ]
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(STextBlock).Tag("Machine.Boost").Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Muted)
					.Text_Lambda([this]
					{
						const FScreenClock& Clock = Machine().Clock;
						if (Clock.Sloops == 0) return INVTEXT("They make more from the same items");
						return FText::Format(INVTEXT("Makes {0} times as much from the same items"), Number(1 + double(Clock.Sloops) / FMath::Max(Clock.MaxSloops, 1)));
					})
				]
			]
		];
}

TSharedRef<SWidget> SMachineScreen::NumberField(FName Called, TFunction<double()> Get, TFunction<void(double)> Set, const FText& Unit)
{
	return SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth()
		[
			SNew(SBox).WidthOverride(120)
			[
				// The game keeps four digits of a clock speed.
				Pieces::NumberField(Called, MoveTemp(Get), MoveTemp(Set), 4)
			]
		]
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 0, 0) [ SNew(SBox).WidthOverride(60) [ Ui::Label(Unit, Ui::Body, Ui::Muted) ] ];
}

TSharedRef<SWidget> SMachineScreen::Socket(FName Called, const TCHAR* Item, TFunction<bool()> IsFull, TFunction<void()> Do)
{
	return SNew(SButton).Tag(Called).ButtonStyle(&Ui::Button()).ContentPadding(4).IsFocusable(false)
		.OnClicked_Lambda([Do = MoveTemp(Do)] { Do(); return FReply::Handled(); })
		[
			SNew(SBox).WidthOverride(48).HeightOverride(48)
			[
				SNew(SOverlay)
				+ SOverlay::Slot()
				[
					// A dim picture shows what fits in an empty one.
					SNew(SImage).ColorAndOpacity_Lambda([IsFull] { return FLinearColor(1, 1, 1, IsFull() ? 1 : 0.15f); })
					.Image_Lambda([this, Path = FString(Item)]
					{
						const FScreenItem* Known = Screens->Catalog.Items.Find(Path);
						return Screens->Pictures->Texture(Known ? Known->Icon : FString());
					})
				]
				+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Edge()).Visibility_Lambda([IsFull] { return IsFull() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; }) ]
			]
		];
}

TSharedRef<SWidget> SMachineScreen::Flow(const FScreenFlow& Item) const
{
	const FScreenItem* Known = Screens->Catalog.Items.Find(Item.Item);
	const FText Unit = !Known || Known->IsSolid ? FText() : INVTEXT(" m\u00B3"), Name = FText::FromString(Item.Name);
	return SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth() [ SNew(SBox).WidthOverride(40).HeightOverride(40) [ SNew(SImage).Image(Screens->Pictures->Texture(Known ? Known->Icon : FString())) ] ]
		+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0)
		[ SNew(STextBlock).Text(Item.Amount > 0 ? FText::Format(INVTEXT("{0}{1} {2}"), Rounded(Item.Amount), Unit, Name) : Name).Font(Ui::Font()).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis) ]
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
		[
			// Follows the slider while it is dragged.
			SNew(STextBlock).Font(Ui::Font()).ColorAndOpacity(Ui::Muted)
			.Text_Lambda([this, Rate = Item.PerMinute, Unit] { return FText::Format(INVTEXT("{0}{1} per min"), Rounded(AtSpeed(Rate)), Unit); })
		];
}

double SMachineScreen::AtSpeed(double Rate) const
{
	return Machine().Clock.MaxPercent > 0 ? Rate * Percent / Machine().Clock.Percent : Rate;
}

void SMachineScreen::Note(const FJsonObject& Changed)
{
	TArray<FString> Lines;
	const TArray<TSharedPtr<FJsonValue>>* Told;
	if (Changed.TryGetArrayField(TEXT("notes"), Told))
		for (const TSharedPtr<FJsonValue>& Each : *Told) Lines.AddUnique(Each->AsObject()->GetStringField(TEXT("message")));
	Notes = FString::Join(Lines, TEXT("\n"));
}

void SMachineScreen::Reset()
{
	Notes.Empty();
	Words.Empty();
	SearchField->SetText(FText());
	bFresh = true;
	Percent = 100;
}

void SMachineScreen::Fill()
{
	Percent = Machine().Clock.Percent;
	Sloops = Machine().Clock.Sloops;
	ListRecipes();
	ListWork();
	ListSloops();
}

void SMachineScreen::ListRecipes()
{
	RecipeRows->ClearChildren();
	FString Group;
	for (const FScreenRecipe& Recipe : Machine().Recipes)
	{
		FString All = Recipe.Name;
		for (const TArray<FScreenFlow>* Items : {&Recipe.Ingredients, &Recipe.Products})
			for (const FScreenFlow& Item : *Items) All += TEXT(" ") + Item.Name;
		if (!Pieces::Matches(All, Words)) continue;
		const FScreenItem* Product = Recipe.Products.IsEmpty() ? nullptr : Screens->Catalog.Items.Find(Recipe.Products[0].Item);
		TArray<FString> From;
		for (const FScreenFlow& Item : Recipe.Ingredients) From.Add(Item.Name);
		// The last part of the class path, such as Recipe_IronPlate_C.
		FString Class;
		Recipe.Path.Split(TEXT("."), nullptr, &Class, ESearchCase::CaseSensitive, ESearchDir::FromEnd);
		if (Recipe.Group != Group)
		{
			Group = Recipe.Group;
			RecipeRows->AddSlot().AutoHeight().Padding(0, RecipeRows->NumSlots() > 0 ? 8 : 0, 0, 4) [ Ui::Label(FText::FromString(Group), Ui::Small, Ui::Muted) ];
		}
		TSharedPtr<SOverlay> Row;
		RecipeRows->AddSlot().AutoHeight().Padding(0, 0, 8, 4)
		[
			SAssignNew(Row, SOverlay)
			+ SOverlay::Slot()
			[
				SNew(SButton).Tag(FName(TEXT("Machine.Recipe.") + Class)).ButtonStyle(&Ui::Button()).IsFocusable(false)
				.OnClicked_Lambda([this, Path = Recipe.Path] { SetRecipe(Path); return FReply::Handled(); })
				[
					SNew(SHorizontalBox)
					+ SHorizontalBox::Slot().AutoWidth() [ SNew(SBox).WidthOverride(40).HeightOverride(40) [ SNew(SImage).Image(Screens->Pictures->Texture(Product ? Product->Icon : FString())) ] ]
					+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0, 0, 0)
					[
						SNew(SVerticalBox)
						+ SVerticalBox::Slot().AutoHeight() [ SNew(STextBlock).Text(FText::FromString(Recipe.Name)).Font(Ui::Font()).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis) ]
						+ SVerticalBox::Slot().AutoHeight() [ SNew(STextBlock).Text(FText::FromString(FString::Join(From, TEXT(", ")))).Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Muted).OverflowPolicy(ETextOverflowPolicy::Ellipsis) ]
					]
				]
			]
			+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Edge()).Visibility(Recipe.Path == Machine().Recipe ? EVisibility::HitTestInvisible : EVisibility::Collapsed) ]
		];
		if (bFresh && Recipe.Path == Machine().Recipe) RecipeScroll->ScrollDescendantIntoView(Row, false, EDescendantScrollDestination::Center);
	}
	bFresh = false;
	if (RecipeRows->NumSlots() == 0) RecipeRows->AddSlot().AutoHeight() [ Ui::Label(INVTEXT("No recipe here has these words."), Ui::Body, Ui::Muted) ];
}

void SMachineScreen::ListWork()
{
	WorkRows->ClearChildren();
	if (!Machine().Fuels.IsEmpty()) return ListFuels();
	const FScreenRecipe* Recipe = Chosen();
	if (!Recipe)
	{
		WorkRows->AddSlot().AutoHeight() [ Head(TEXT("No recipe yet")) ];
		WorkRows->AddSlot().AutoHeight().Padding(0, 8, 0, 0) [ Ui::Label(INVTEXT("Choose what this machine makes."), Ui::Body, Ui::Muted) ];
		return;
	}
	const auto Add = [this](const TCHAR* Title, const TArray<FScreenFlow>& Items)
	{
		if (Items.IsEmpty()) return;
		WorkRows->AddSlot().AutoHeight() [ Head(Title) ];
		for (const FScreenFlow& Item : Items) WorkRows->AddSlot().AutoHeight().Padding(0, 8, 8, 0) [ Flow(Item) ];
		WorkRows->AddSlot().AutoHeight().Padding(0, 0, 0, 16) [ SNullWidget::NullWidget ];
	};
	Add(TEXT("Takes"), Recipe->Ingredients);
	Add(TEXT("Makes"), Recipe->Products);
	WorkRows->AddSlot().AutoHeight()
	[
		SNew(STextBlock).Tag("Machine.Seconds").Font(Ui::Font()).ColorAndOpacity(Ui::Muted)
		.Text_Lambda([this, Seconds = Recipe->Seconds]
		{
			const double Now = Machine().Clock.MaxPercent > 0 ? Seconds * Machine().Clock.Percent / Percent : Seconds;
			return FText::Format(INVTEXT("{0} s each time"), Rounded(Now));
		})
	];
}

void SMachineScreen::ListFuels()
{
	WorkRows->AddSlot().AutoHeight() [ Head(TEXT("Burns one of these")) ];
	for (const FScreenFuel& Fuel : Machine().Fuels)
	{
		FScreenFlow Burnt;
		Burnt.Item = Fuel.Item;
		Burnt.Name = Fuel.Name;
		Burnt.PerMinute = Fuel.PerMinute;
		WorkRows->AddSlot().AutoHeight().Padding(0, 8, 8, 0) [ Flow(Burnt) ];
		if (Fuel.Water <= 0 && Fuel.Waste.Name.IsEmpty()) continue;
		// Under the name, past the picture.
		WorkRows->AddSlot().AutoHeight().Padding(52, 0, 8, 0)
		[
			SNew(STextBlock).Tag(FName(TEXT("Machine.Fuel.") + Fuel.Name)).Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Muted)
			.Text_Lambda([this, Water = Fuel.Water, Waste = Fuel.Waste]
			{
				TArray<FText> Lines;
				if (Water > 0) Lines.Add(FText::Format(INVTEXT("Needs {0} m\u00B3 of water per min."), Rounded(AtSpeed(Water))));
				if (!Waste.Name.IsEmpty()) Lines.Add(FText::Format(INVTEXT("Leaves {0} {1} per min."), Rounded(AtSpeed(Waste.PerMinute)), FText::FromString(Waste.Name)));
				return FText::Join(INVTEXT(" "), Lines);
			})
		];
	}
}

void SMachineScreen::ListSloops()
{
	SloopRow->ClearChildren();
	for (int32 I = 0; I < Machine().Clock.MaxSloops; ++I)
	{
		SloopRow->AddSlot().AutoWidth().Padding(0, 0, 8, 0)
		[
			Socket(FName(*FString::Printf(TEXT("Machine.Sloop.%d"), I + 1)), Sloop, [this, I] { return Sloops > I; },
				[this, I] { SetSloops(Sloops > I ? I : I + 1); })
		];
	}
}

const FScreenMachine& SMachineScreen::Machine() const
{
	return Screens->Machine;
}

const FScreenRecipe* SMachineScreen::Chosen() const
{
	return Machine().Recipes.FindByPredicate([this](const FScreenRecipe& Each) { return Each.Path == Machine().Recipe; });
}

bool SMachineScreen::IsSettled() const
{
	return Screens->IsMachineKnown();
}

void SMachineScreen::SetRecipe(const FString& Recipe)
{
	if (Recipe == Machine().Recipe && IsSettled()) return;
	Screens->GetPawn().Ask(TEXT("recipe"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("machine"), Machine().Type);
		Request.SetStringField(TEXT("recipe"), Recipe);
		Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(Machine().Id)});
	});
}

void SMachineScreen::SetPercent(double To)
{
	Percent = FMath::Clamp(To, LeastPercent, Machine().Clock.MaxPercent);
	if (FMath::IsNearlyEqual(Percent, Machine().Clock.Percent, 0.00005) && IsSettled()) return;
	Screens->GetPawn().Ask(TEXT("clock"), [&](FJsonObject& Request)
	{
		Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(Machine().Id)});
		Request.SetNumberField(TEXT("percent"), Percent);
	});
}

void SMachineScreen::SetSloops(int32 To)
{
	Sloops = To;
	Screens->GetPawn().Ask(TEXT("clock"), [&](FJsonObject& Request)
	{
		Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(Machine().Id)});
		Request.SetNumberField(TEXT("sloops"), To);
	});
}

void SMachineScreen::Pause(bool bTo)
{
	if (bTo == Machine().IsPaused()) return;
	Screens->GetPawn().Ask(TEXT("options"), [&](FJsonObject& Request)
	{
		Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(Machine().Id)});
		Request.SetBoolField(TEXT("isPaused"), bTo);
	});
	// Shows it at once, because the next click can come before the answer.
	Machine().Options->SetBoolField(TEXT("isPaused"), bTo);
}

void SMachineScreen::Escape()
{
	// As in the build menu, a search goes first.
	if (Words.IsEmpty()) Screens->Show(EScreen::None);
	else SearchField->SetText(FText());
}
