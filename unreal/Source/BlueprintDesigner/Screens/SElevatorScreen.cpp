#include "SElevatorScreen.h"

#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "SBlueprintPieces.h"
#include "SPickers.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
constexpr int32 NoIcon = -1;

TSharedRef<SWidget> Head(const FText& Words)
{
	return Ui::Label(Words, Ui::Heading, Ui::Text, true);
}

FLinearColor ColorOf(const FScreenFloor* Floor)
{
	FLinearColor Color = FLinearColor::White;
	for (int32 I = 0; Floor && I < 4 && I < Floor->Color.Num(); ++I) Color.Component(I) = Floor->Color[I];
	return Color;
}
}

void SElevatorScreen::Construct(const FArguments& InArgs, const TSharedRef<FDesignerScreens>& InScreens)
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
				SNew(SBox).WidthOverride(1160).HeightOverride(820)
				[
					Pieces::Panel(SNew(SVerticalBox)
						+ SVerticalBox::Slot().AutoHeight()
						[
							SNew(SHorizontalBox)
							+ SHorizontalBox::Slot().AutoWidth() [ Screens->Picture(Part, 64) ]
							+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(16, 0)
							[
								SNew(STextBlock).Tag("Elevator.Name").Font(Ui::Font(Ui::Title, true)).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
								.Text_Lambda([this] { return FText::FromString(Screens->Machine.Name); })
							]
							+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Top) [ Pieces::Button(INVTEXT("Done"), Ui::MainButton(), "Elevator.Done", [this] { Escape(); }) ]
						]
						+ SVerticalBox::Slot().FillHeight(1).Padding(0, 24, 0, 0)
						[
							SNew(SHorizontalBox)
							+ SHorizontalBox::Slot().AutoWidth()
							[
								SNew(SBox).WidthOverride(480).Padding(FMargin(0, 0, 32, 0))
								[
									SNew(SVerticalBox)
									+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 8) [ Head(INVTEXT("Floors")) ]
									+ SVerticalBox::Slot().FillHeight(1) [ SAssignNew(Rows, SScrollBox).ScrollBarStyle(&Ui::ScrollBar()) ]
									+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 8) [ Head(INVTEXT("Music")) ]
									+ SVerticalBox::Slot().AutoHeight() [ SAssignNew(Songs, SWrapBox).UseAllottedSize(true) ]
								]
							]
							+ SHorizontalBox::Slot().FillWidth(1) [ Settings() ]
						]
						+ SVerticalBox::Slot().AutoHeight() [ SNew(SBlueprintMessage, *Screens, EScreen::Elevator).Tag("Elevator.Message") ])
				]
			]
		]
		+ SOverlay::Slot() [ SAssignNew(Icons, SIconPicker, *Screens).Screen(TEXT("Elevator")) ]
	];
}

TSharedRef<SWidget> SElevatorScreen::Settings()
{
	return SNew(SScrollBox).ScrollBarStyle(&Ui::ScrollBar())
		+ SScrollBox::Slot() [ Head(INVTEXT("Name of the floor")) ]
		+ SScrollBox::Slot().Padding(0, 8, 8, 16)
		[
			SAssignNew(NameField, SEditableTextBox).Tag("Elevator.FloorName").Style(&Ui::Field()).SelectAllTextWhenFocused(true).ClearKeyboardFocusOnCommit(false)
			.HintText(INVTEXT("Named after its height"))
			.Text_Lambda([this] { return FText::FromString(Name); })
			.OnTextChanged_Lambda([this](const FText& Typed) { Name = Typed.ToString(); })
			.OnTextCommitted_Lambda([this](const FText&, ETextCommit::Type)
			{
				FScreenFloor* Its = Find(Floor);
				if (!Its || Its->Name.Equals(Name)) return;
				Its->Name = Name;
				Send(TEXT("name"));
			})
		]
		+ SScrollBox::Slot() [ Head(INVTEXT("Icon")) ]
		+ SScrollBox::Slot().Padding(0, 8, 8, 16)
		[
			SNew(SHorizontalBox)
			+ SHorizontalBox::Slot().FillWidth(1)
			[
				SNew(SButton).Tag("Elevator.Icon").ButtonStyle(&Ui::Button()).IsFocusable(false)
				.OnClicked_Lambda([this]
				{
					const FScreenFloor* Its = Find(Floor);
					Icons->Ask(Its ? Its->Icon : NoIcon, FString(), [this](const FScreenIcon& Chosen) { SetIcon(Chosen.Id); });
					FocusSoon(Icons->Field());
					return FReply::Handled();
				})
				[
					SNew(SBox).MinDesiredHeight(36).VAlign(VAlign_Center)
					[
						SNew(STextBlock).Tag("Elevator.IconName").Font(Ui::Font()).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
						.Text_Lambda([this]
						{
							const FScreenFloor* Its = Find(Floor);
							if (!Its || Its->Icon == NoIcon) return INVTEXT("Choose an icon");
							const FScreenIcon* Known = Screens->Catalog.Icons.FindByPredicate([Its](const FScreenIcon& Each) { return Each.Id == Its->Icon; });
							return Known ? FText::FromString(Known->Name) : INVTEXT("Unknown icon");
						})
					]
				]
			]
			+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(8, 0, 0, 0)
			[
				SNew(SBox).Visibility_Lambda([this] { const FScreenFloor* Its = Find(Floor); return Its && Its->Icon != NoIcon ? EVisibility::Visible : EVisibility::Collapsed; })
				[ Pieces::Button(INVTEXT("No icon"), Ui::FlatButton(), "Elevator.NoIcon", [this] { SetIcon(NoIcon); }) ]
			]
		]
		+ SScrollBox::Slot() [ Head(INVTEXT("Color of the icon")) ]
		+ SScrollBox::Slot().Padding(0, 8, 8, 0)
		[
			SAssignNew(Mix, SColorMix, [this] { return ColorOf(Find(Floor)); }, [this](const FLinearColor& To)
			{
				if (FScreenFloor* Its = Find(Floor)) Its->Color = {To.R, To.G, To.B, ColorOf(Its).A};
			}, [this] { Send(TEXT("color")); }).Screen(TEXT("Elevator"))
		];
}

void SElevatorScreen::Open()
{
	Icons->Close();
	const FScreenElevator& Elevator = Screens->Machine.Elevator;
	Floor = Find(Screens->Machine.Id) || Elevator.Floors.IsEmpty() ? Screens->Machine.Id : Elevator.Floors[0].Id;
	Name.Empty();
	Fill();
}

void SElevatorScreen::Fill()
{
	bList = true;
	if (const FScreenFloor* Its = Find(Floor); Its && !NameField->HasKeyboardFocus()) Name = Its->Name;
	Mix->Read();
}

bool SElevatorScreen::CustomPrepass(float LayoutScaleMultiplier)
{
	if (bList) List();
	bList = false;
	return true;
}

void SElevatorScreen::List()
{
	Rows->ClearChildren();
	int32 Number = 0;
	for (const FScreenFloor& Each : Screens->Machine.Elevator.Floors)
		Rows->AddSlot().Padding(0, 0, 8, 8)
		[
			SNew(SOverlay)
			+ SOverlay::Slot()
			[
				SNew(SButton).Tag(FName(*FString::Printf(TEXT("Elevator.Floor.%d"), ++Number))).ButtonStyle(&Ui::Button()).IsFocusable(false).HAlign(HAlign_Fill)
				.OnClicked_Lambda([this, Id = Each.Id] { Choose(Id); return FReply::Handled(); })
				[
					SNew(SHorizontalBox)
					+ SHorizontalBox::Slot().AutoWidth() [ Icon(Each.Id, 40) ]
					+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0, 0, 0)
					[
						SNew(STextBlock).Tag(FName(*FString::Printf(TEXT("Elevator.FloorName.%d"), Number))).Font(Ui::Font()).ColorAndOpacity(Ui::Text).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
						.Text_Lambda([this, Id = Each.Id] { const FScreenFloor* Its = Find(Id); return FText::FromString(Its ? Its->Name : FString()); })
					]
				]
			]
			+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Edge()).Visibility_Lambda([this, Id = Each.Id] { return Floor == Id ? EVisibility::HitTestInvisible : EVisibility::Collapsed; }) ]
		];
	Songs->ClearChildren();
	for (const FScreenSong& Song : Screens->Machine.Elevator.Songs)
		Songs->AddSlot().Padding(0, 0, 8, 8)
		[
			Pieces::Choice(FText::FromString(Song.Name), FName(*FString::Printf(TEXT("Elevator.Song.%d"), Song.Id)), [this, Id = Song.Id] { return Screens->Machine.Elevator.Song == Id; }, [this, Id = Song.Id]
			{
				Screens->Machine.Elevator.Song = Id;
				Screens->GetPawn().Ask(TEXT("elevator"), [this, Id](FJsonObject& Request)
				{
					Request.SetStringField(TEXT("id"), Screens->Machine.Elevator.Id);
					Request.SetNumberField(TEXT("song"), Id);
				});
			})
		];
}

TSharedRef<SWidget> SElevatorScreen::Icon(const FString& Id, float Size) const
{
	return SNew(SBox).WidthOverride(Size).HeightOverride(Size)
	[
		SNew(SImage)
		.Visibility_Lambda([this, Id] { const FScreenFloor* Its = Find(Id); return Its && Its->Icon != NoIcon ? EVisibility::HitTestInvisible : EVisibility::Hidden; })
		.ColorAndOpacity_Lambda([this, Id] { return ColorOf(Find(Id)).GetClamped().CopyWithNewOpacity(1); })
		.Image_Lambda([this, Id]
		{
			const FScreenFloor* Its = Find(Id);
			const FScreenIcon* Known = Its ? Screens->Catalog.Icons.FindByPredicate([Its](const FScreenIcon& Each) { return Each.Id == Its->Icon; }) : nullptr;
			return Screens->Pictures->Texture(Known ? Known->Icon : FString());
		})
	];
}

FScreenFloor* SElevatorScreen::Find(const FString& Id) const
{
	return Screens->Machine.Elevator.Floors.FindByPredicate([&Id](const FScreenFloor& Each) { return Each.Id == Id; });
}

void SElevatorScreen::Choose(const FString& Id)
{
	// The name that is still being typed goes to the floor it was typed for.
	FSlateApplication::Get().SetKeyboardFocus(AsShared());
	Floor = Id;
	Fill();
}

void SElevatorScreen::Send(const TCHAR* Field)
{
	const FScreenFloor* Its = Find(Floor);
	if (!Its) return;
	const TSharedRef<FJsonObject> Change = MakeShared<FJsonObject>();
	Change->SetStringField(TEXT("id"), Its->Id);
	if (FCString::Strcmp(Field, TEXT("name")) == 0) Change->SetStringField(Field, Its->Name);
	else if (FCString::Strcmp(Field, TEXT("icon")) == 0) Change->SetNumberField(Field, Its->Icon);
	else
	{
		TArray<TSharedPtr<FJsonValue>> Values;
		for (const double Each : Its->Color) Values.Add(MakeShared<FJsonValueNumber>(Each));
		Change->SetArrayField(Field, Values);
	}
	Screens->GetPawn().Ask(TEXT("elevator"), [&](FJsonObject& Request)
	{
		Request.SetStringField(TEXT("id"), Screens->Machine.Elevator.Id);
		Request.SetObjectField(TEXT("floor"), Change);
	});
}

void SElevatorScreen::SetIcon(int32 To)
{
	FScreenFloor* Its = Find(Floor);
	if (!Its || Its->Icon == To) return;
	Its->Icon = To;
	Send(TEXT("icon"));
}

void SElevatorScreen::Escape()
{
	if (Icons->IsAsking()) return Icons->Escape();
	// A field that is still being typed in hands over its words only when it loses the keyboard.
	FSlateApplication::Get().SetKeyboardFocus(AsShared());
	Screens->Show(EScreen::None);
}
