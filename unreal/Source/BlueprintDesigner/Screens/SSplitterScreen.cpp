#include "SSplitterScreen.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Misc/Paths.h"
#include "SBlueprintPieces.h"
#include "SPickers.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
/** For all outputs of a programmable splitter together, as in the helper, src/augment/splitters.ts. */
constexpr int32 MostItems = 64;
}

void SSplitterScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
{
	bHasCustomPrepass = true;
	Screens = &InScreens.Get();
	const TAttribute<FHandItem> Part = TAttribute<FHandItem>::CreateLambda([this] { return FHandItem{Screens->Machine.Type, false}; });
	ChildSlot
	[
		SNew(SOverlay)
		+ SOverlay::Slot()
		[
			SNew(SBorder).BorderImage(Pieces::Fill()).BorderBackgroundColor(Ui::Shade).HAlign(HAlign_Center).VAlign(VAlign_Center)
			[
				// A smart splitter always has one row, so its screen can be as small as that.
				SNew(SBox).WidthOverride(1080).HeightOverride_Lambda([this] { return Screens->Machine.Splitter.IsProgrammable ? FOptionalSize(620) : FOptionalSize(); })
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
									SNew(STextBlock).Tag("Splitter.Name").Font(Ui::Font(Ui::Title, true)).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
									.Text_Lambda([this] { return FText::FromString(Screens->Machine.Name); })
								]
								+ SVerticalBox::Slot().AutoHeight() [ Ui::Label(INVTEXT("What leaves through each output, seen from the input"), Ui::Body, Ui::Muted) ]
							]
							+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top) [ Pieces::Button(INVTEXT("Done"), Ui::MainButton(), "Splitter.Done", [this] { Escape(); }) ]
						]
						+ SVerticalBox::Slot().FillHeight(1).Padding(0, 24, 0, 0) [ SAssignNew(Sides, SHorizontalBox) ]
						+ SVerticalBox::Slot().AutoHeight() [ SNew(SBlueprintMessage, *Screens, EScreen::Splitter).Tag("Splitter.Message") ])
				]
			]
		]
		+ SOverlay::Slot() [ SAssignNew(Items, SPicker, Screens->Pictures).Screen(TEXT("Splitter")).Title(INVTEXT("Choose an item")).Nothing(INVTEXT("No item has that name.")) ]
	];
}

void SSplitterScreen::Open()
{
	Items->Close();
	bList = true;
}

void SSplitterScreen::Fill()
{
	bList = true;
}

bool SSplitterScreen::CustomPrepass(float LayoutScaleMultiplier)
{
	if (bList) ListSides();
	bList = false;
	return true;
}

void SSplitterScreen::ListSides()
{
	Sides->ClearChildren();
	for (const FScreenOutput& Output : Screens->Machine.Splitter.Outputs)
		Sides->AddSlot().FillWidth(1).Padding(Sides->NumSlots() > 0 ? 24 : 0, 0, 0, 0) [ Side(Output) ];
}

TSharedRef<SWidget> SSplitterScreen::Side(const FScreenOutput& Output)
{
	const TSharedRef<SScrollBox> Rows = SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar());
	for (int32 I = 0; I < Output.Items.Num(); ++I) Rows->AddSlot().Padding(0, 0, 0, 8) [ Row(Output, I) ];
	const TSharedRef<SVerticalBox> All = SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 12) [ Ui::Label(FText::FromString(Output.Side), Ui::Heading, Ui::Text, true) ];
	if (Output.Items.IsEmpty()) All->AddSlot().AutoHeight().Padding(0, 0, 0, 12) [ Ui::Label(INVTEXT("Nothing"), Ui::Body, Ui::Muted) ];
	All->AddSlot().FillHeight(1) [ Rows ];
	int32 Has = 0;
	for (const FScreenOutput& Each : Screens->Machine.Splitter.Outputs) Has += Each.Items.Num();
	if (Screens->Machine.Splitter.IsProgrammable && Has >= MostItems)
		All->AddSlot().AutoHeight().Padding(0, 8, 0, 0) [ Ui::Label(FText::Format(INVTEXT("Full, with {0} items in all"), MostItems), Ui::Body, Ui::Muted) ];
	else if (Screens->Machine.Splitter.IsProgrammable)
		All->AddSlot().AutoHeight().Padding(0, 8, 0, 0)
		[ Pieces::Button(INVTEXT("Add"), Ui::Button(), FName(TEXT("Splitter.Add.") + Output.Side), [this, Output] { Ask(Output, Output.Items.Num()); }) ];
	return All;
}

TSharedRef<SWidget> SSplitterScreen::Row(const FScreenOutput& Output, int32 At)
{
	const FString Path = Output.Items[At], Called = FString::Printf(TEXT("%s.%d"), *Output.Side, At + 1);
	const FScreenItem* Item = Screens->Catalog.Items.Find(Path);
	const FScreenRule* Rule = Screens->Catalog.Rules.FindByPredicate([&Path](const FScreenRule& Each) { return Each.Path == Path; });
	const TSharedRef<SHorizontalBox> Its = SNew(SHorizontalBox);
	if (Item) Its->AddSlot().AutoWidth() [ SNew(SBox).WidthOverride(40).HeightOverride(40) [ SNew(SImage).Image(Screens->Pictures->Texture(Item->Icon)) ] ];
	Its->AddSlot().FillWidth(1).VAlign(VAlign_Center).Padding(Item ? 12 : 4, 0, 0, 0)
	[
		SNew(SBox).MinDesiredHeight(40).VAlign(VAlign_Center)
		[
			SNew(SVerticalBox)
			+ SVerticalBox::Slot().AutoHeight()
			[
				SNew(STextBlock).Font(Ui::Font()).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
				.Text(FText::FromString(Rule ? Rule->Name : Item ? Item->Name : FPaths::GetExtension(Path)))
			]
			+ SVerticalBox::Slot().AutoHeight()
			[
				SNew(STextBlock).Font(Ui::Font(Ui::Small)).ColorAndOpacity(Ui::Muted).AutoWrapText(true)
				.Text(FText::FromString(Rule ? Rule->About : FString())).Visibility(Rule ? EVisibility::HitTestInvisible : EVisibility::Collapsed)
			]
		]
	];
	const TSharedRef<SHorizontalBox> All = SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().FillWidth(1)
		[
			SNew(SButton).Tag(FName(TEXT("Splitter.Item.") + Called)).ButtonStyle(&Ui::Button()).IsFocusable(false).HAlign(HAlign_Fill)
			.OnClicked_Lambda([this, Output, At] { Ask(Output, At); return FReply::Handled(); })
			[ Its ]
		];
	if (Screens->Machine.Splitter.IsProgrammable)
		All->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(4, 0, 8, 0)
		[
			Pieces::Button(INVTEXT("Remove"), Ui::FlatButton(), FName(TEXT("Splitter.Remove.") + Called), [this, Output, At]
			{
				TArray<FString> Rest = Output.Items;
				Rest.RemoveAt(At);
				Send(Output.Output, Rest);
			})
		];
	return All;
}

void SSplitterScreen::Ask(const FScreenOutput& Output, int32 At)
{
	TArray<FPick> Picks;
	for (const FScreenRule& Rule : Screens->Catalog.Rules) Picks.Add({Rule.Path, Rule.Name, FString(), FString(), Rule.About});
	TArray<FPick> Named;
	for (const auto& [Path, Item] : Screens->Catalog.Items)
		if (Item.IsSolid) Named.Add({Path, Item.Name, Item.Icon});
	Named.Sort([](const FPick& A, const FPick& B) { return A.Name < B.Name; });
	Picks.Append(Named);
	// An output can't have the same one twice.
	Picks.RemoveAll([&Output, At](const FPick& Pick) { const int32 Its = Output.Items.Find(Pick.Id); return Its != INDEX_NONE && Its != At; });
	Items->Ask(MoveTemp(Picks), {}, Output.Items.IsValidIndex(At) ? Output.Items[At] : FString(), [this, Output, At](const FString& Chosen)
	{
		TArray<FString> Now = Output.Items;
		if (Now.IsValidIndex(At)) Now[At] = Chosen;
		else Now.Add(Chosen);
		Send(Output.Output, Now);
	});
	FocusSoon(Items->Field());
}

void SSplitterScreen::Send(int32 Output, const TArray<FString>& Chosen)
{
	// Shows it at once, because the next click can come before the answer.
	for (FScreenOutput& Each : Screens->Machine.Splitter.Outputs)
		if (Each.Output == Output) Each.Items = Chosen;
	Fill();
	Screens->GetPawn().Ask(TEXT("splitter"), [&](FJsonObject& Request)
	{
		Request.SetArrayField(TEXT("ids"), {MakeShared<FJsonValueString>(Screens->Machine.Id)});
		Request.SetNumberField(TEXT("output"), Output);
		TArray<TSharedPtr<FJsonValue>> Paths;
		for (const FString& Path : Chosen) Paths.Add(MakeShared<FJsonValueString>(Path));
		Request.SetArrayField(TEXT("items"), Paths);
	});
}

void SSplitterScreen::Escape()
{
	if (Items->IsAsking()) Items->Escape();
	else Screens->Show(EScreen::None);
}
