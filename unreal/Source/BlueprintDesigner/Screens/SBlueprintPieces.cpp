#include "SBlueprintPieces.h"

#include "Algo/AllOf.h"
#include "Brushes/SlateRoundedBoxBrush.h"
#include "DesignerPawn.h"
#include "DesignerScreens.h"
#include "Framework/Application/SlateApplication.h"
#include "Misc/Paths.h"
#include "PlaySettings.h"
#include "Rendering/DrawElements.h"
#include "SBlueprintScreens.h"
#include "Styling/CoreStyle.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

namespace Pieces
{
TSharedRef<SWidget> Picture(const TSharedRef<FPictures>& Pictures, const FCard& Card, float Size)
{
	return SNew(SBox).WidthOverride(Size).HeightOverride(Size)
	[
		SNew(SOverlay)
		+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Box()).ColorAndOpacity_Lambda([Color = Card.Color] { return Color.Get().CopyWithNewOpacity(1); }) ]
		+ SOverlay::Slot() [ SNew(SImage).Image(Ui::Edge(false)) ]
		+ SOverlay::Slot().Padding(Size * 0.08f)
		[
			SNew(SImage).Image_Lambda([Pictures, Icon = Card.Icon] { return Pictures->Texture(Icon.Get()); })
		]
		+ SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
		[
			SNew(STextBlock).Font(Ui::Font(Ui::Title, true))
			.Text_Lambda([Name = Card.Name] { return FText::FromString(Name.Get().Left(1).ToUpper()); })
			.ColorAndOpacity_Lambda([Color = Card.Color] { return FSlateColor(Color.Get().GetLuminance() > 0.3f ? FLinearColor::Black : Ui::Text); })
			.Visibility_Lambda([Pictures, Icon = Card.Icon] { return Pictures->HasTexture(Icon.Get()) ? EVisibility::Collapsed : EVisibility::HitTestInvisible; })
		]
	];
}

TSharedRef<SWidget> Card(const TSharedRef<FPictures>& Pictures, const FCard& Card)
{
	const auto Line = [](const TAttribute<FText>& Words, int32 Size, const FLinearColor& Color, bool bBold)
	{
		return SNew(STextBlock).Text(Words).Font(Ui::Font(Size, bBold)).ColorAndOpacity(Color).OverflowPolicy(ETextOverflowPolicy::Ellipsis);
	};
	const TAttribute<FText> Name = TAttribute<FText>::CreateLambda([Name = Card.Name] { return FText::FromString(Name.Get()); });
	const TAttribute<FText> Description = TAttribute<FText>::CreateLambda([Words = Card.Description] { return FText::FromString(Words.Get().ToString().Replace(TEXT("\r"), TEXT("")).Replace(TEXT("\n"), TEXT(" "))); });
	return SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Raised).Padding(8)
	[
		SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center) [ Picture(Pictures, Card, 60) ]
		+ SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(12, 0, 4, 0)
		[
			SNew(SVerticalBox)
			+ SVerticalBox::Slot().AutoHeight() [ Line(Name, Ui::Body, Ui::Text, true) ]
			+ SVerticalBox::Slot().AutoHeight() [ Line(Card.Date, Ui::Small, Ui::Muted, false) ]
			+ SVerticalBox::Slot().AutoHeight() [ Line(Description, Ui::Small, Ui::Muted, false) ]
		]
	];
}

TSharedRef<SButton> Button(const TAttribute<FText>& Words, const FButtonStyle& Style, FName Tag, TFunction<void()> Do)
{
	return SNew(SButton).Tag(Tag).ButtonStyle(&Style).IsFocusable(false).HAlign(HAlign_Center).VAlign(VAlign_Center)
		.OnClicked_Lambda([Do = MoveTemp(Do)] { Do(); return FReply::Handled(); })
		[
			SNew(STextBlock).Text(Words).Font(Ui::Font()).ColorAndOpacity(FSlateColor::UseForeground())
		];
}

TSharedRef<SWidget> Named(const TSharedRef<SWidget>& Picture, const TAttribute<FText>& Name, float Tile)
{
	const TSharedRef<STextBlock> Words = Ui::Label(Name, Ui::Small, Ui::Text);
	Words->SetWrapTextAt(Tile - 8);
	Words->SetJustification(ETextJustify::Center);
	return SNew(SVerticalBox)
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center) [ Picture ]
		+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center)
		[
			// Two lines.
			SNew(SBox).MaxDesiredHeight(32).Clipping(EWidgetClipping::ClipToBounds).Visibility_Lambda([Name] { return Name.Get().IsEmpty() ? EVisibility::Collapsed : EVisibility::HitTestInvisible; }) [ Words ]
		];
}

TSharedRef<SWidget> NumberField(FName Tag, TFunction<double()> Get, TFunction<void(double)> Set, int32 Digits)
{
	const auto Words = [Get = MoveTemp(Get), Digits]
	{
		FNumberFormattingOptions Options;
		Options.MaximumFractionalDigits = Digits;
		Options.UseGrouping = false;
		return FText::AsNumber(Get(), &Options);
	};
	return SNew(SEditableTextBox).Tag(Tag).Style(&Ui::Field()).SelectAllTextWhenFocused(true).ClearKeyboardFocusOnCommit(false)
		.Text_Lambda(Words)
		.OnTextCommitted_Lambda([Words, Set = MoveTemp(Set)](const FText& Typed, ETextCommit::Type How)
		{
			// Numbers are shown the way the person's Windows writes them, so a comma can be the point.
			const FString Value = Typed.ToString().TrimStartAndEnd().Replace(TEXT(","), TEXT(".")).Replace(TEXT("%"), TEXT(""));
			if (How != ETextCommit::OnCleared && Value.IsNumeric() && !Typed.EqualTo(Words())) Set(FCString::Atod(*Value));
		});
}

TSharedRef<SWidget> Choice(const TAttribute<FText>& Words, FName Tag, TFunction<bool()> IsChosen, TFunction<void()> Do)
{
	return SNew(SOverlay)
		+ SOverlay::Slot() [ Button(Words, Ui::Button(), Tag, MoveTemp(Do)) ]
		+ SOverlay::Slot()
		[
			SNew(SImage).Image(Ui::Edge())
			.Visibility_Lambda([IsChosen = MoveTemp(IsChosen)] { return IsChosen() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
		];
}

TSharedRef<SWidget> Question(const TAttribute<FText>& Words, const TArray<TSharedRef<SWidget>>& Answers)
{
	const TSharedRef<SHorizontalBox> Row = SNew(SHorizontalBox);
	for (const TSharedRef<SWidget>& Answer : Answers) Row->AddSlot().AutoWidth().Padding(0, 0, 8, 0) [ Answer ];
	return SNew(SBorder).Tag("Question").BorderImage(Fill()).BorderBackgroundColor(Ui::Shade).HAlign(HAlign_Center).VAlign(VAlign_Center)
	[
		SNew(SBox).WidthOverride(520)
		[
			Panel(SNew(SVerticalBox)
				+ SVerticalBox::Slot().AutoHeight()
				[
					SNew(STextBlock).Text(Words).Font(Ui::Font(Ui::Heading)).ColorAndOpacity(Ui::Text).AutoWrapText(true).WrappingPolicy(ETextWrappingPolicy::AllowPerCharacterWrapping)
				]
				+ SVerticalBox::Slot().AutoHeight().Padding(0, 24, 0, 0) [ Row ], true)
		]
	];
}

TSharedRef<SWidget> SureToDelete(FDesignerScreens& Screens, FString& Path, const FString& Called)
{
	return SNew(SBox).Visibility_Lambda([&Path] { return Path.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible; })
	[
		Question(TAttribute<FText>::CreateLambda([&Path]
		{
			return FText::FromString(FString::Printf(TEXT("Delete \"%s\" from the world \"%s\"? Both of its files go to the Recycle Bin."), *FPaths::GetBaseFilename(Path), *FPaths::GetCleanFilename(FPaths::GetPath(Path))));
		}), {
			Button(INVTEXT("Keep it"), Ui::MainButton(), FName(Called + TEXT(".Keep")), [&Path] { Path.Empty(); }),
			Button(INVTEXT("Delete"), Ui::Button(), FName(Called + TEXT(".Delete")), [&Screens, &Path]
			{
				// Without the helper, the message that says so has to stay.
				if (Screens.GetPawn().IsHelperRunning()) Screens.GetPawn().Message = TEXT("Deleting...");
				Screens.GetPawn().Ask(TEXT("delete"), [&Path](FJsonObject& Request) { Request.SetStringField(TEXT("path"), Path); });
				Path.Empty();
			})})
	];
}

const FSliderStyle& Slider()
{
	static const FSlateBrush Thumb = FSlateRoundedBoxBrush(FLinearColor::White, 3.0f, FLinearColor::Black, 2.0f, FVector2f(10, 22));
	static const FSliderStyle Style = FSliderStyle()
		.SetNormalBarImage(FSlateNoResource()).SetHoveredBarImage(FSlateNoResource()).SetDisabledBarImage(FSlateNoResource())
		.SetNormalThumbImage(Thumb).SetHoveredThumbImage(Thumb).SetDisabledThumbImage(Thumb);
	return Style;
}

TSharedRef<SWidget> Panel(const TSharedRef<SWidget>& Content, bool bSolid)
{
	return SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(bSolid ? Ui::Panel.CopyWithNewOpacity(1) : Ui::Panel).Padding(24) [ Content ];
}

const FSlateBrush* Fill()
{
	return FCoreStyle::Get().GetBrush("GenericWhiteBox");
}

FText SizeText(const FScreenDesigner& Designer)
{
	return FText::FromString(FString::Printf(TEXT("Mk.%d, %d x %d x %d m"), Designer.Mark, Designer.Size, Designer.Size, Designer.Size));
}

FString NameProblem(const FString& Name, const FString& Was, int32 Path)
{
	if (Name.IsEmpty()) return TEXT("Give the blueprint a name.");
	for (const TCHAR Character : Name)
	{
		if (Character < 32) return TEXT("A name can't have line breaks or tabs.");
		if (FString(TEXT("\\/:*?\"<>|")).Contains(FString::Chr(Character))) return FString::Printf(TEXT("A name can't have %c in it."), Character);
	}
	if (Name.EndsWith(TEXT("."))) return TEXT("A name can't end with a dot.");
	// The game takes no such names. A file that has one already can still be saved.
	if (Name != Was)
	{
		if (Name.Contains(TEXT("'"))) return TEXT("The game takes no name with an apostrophe.");
		if (Name.StartsWith(TEXT("."))) return TEXT("The game takes no name that starts with a dot.");
	}
	FString Stem = Name, Rest;
	Name.Split(TEXT("."), &Stem, &Rest);
	const bool bPort = Stem.Len() == 4 && FChar::IsDigit(Stem[3]) && (Stem.StartsWith(TEXT("COM")) || Stem.StartsWith(TEXT("LPT")));
	if (bPort || Stem == TEXT("CON") || Stem == TEXT("PRN") || Stem == TEXT("AUX") || Stem == TEXT("NUL")) return TEXT("Windows keeps this name for itself. Choose another.");
	// Windows' limit for a whole path, with the longer ending of the second file.
	if (Path + 3 > 259) return TEXT("This name is too long.");
	return FString();
}

TArray<FString> Folders(const FScreenWorlds& Worlds, FString& Folder)
{
	TArray<FString> All;
	bool bListed = false;
	for (const FScreenWorld& World : Worlds.Worlds)
	{
		const FString Its = Worlds.Folder / World.Name;
		if (Folder.IsEmpty()) Folder = Its;
		const bool bMine = FPaths::IsSamePath(Its, Folder);
		// Written the same way as in SavePath, so that the two can be compared.
		All.Add(bMine ? Folder : Its);
		bListed |= bMine;
	}
	if (!bListed && !Folder.IsEmpty()) All.Insert(Folder, 0);
	return All;
}

bool Matches(const FString& Text, const FString& Words)
{
	TArray<FString> Each;
	Words.ParseIntoArrayWS(Each);
	return Algo::AllOf(Each, [&Text](const FString& Word) { return Text.Contains(Word); });
}
}

void SBlueprintMessage::Construct(const FArguments& InArgs, FDesignerScreens& InScreens, EScreen InMine)
{
	Screens = &InScreens;
	Mine = InMine;
	Screens->GetPawn().OnReply.AddSP(this, &SBlueprintMessage::Hear);
	SetVisibility(TAttribute<EVisibility>::CreateLambda([this] { return HasNews() ? EVisibility::Visible : EVisibility::Collapsed; }));
	ChildSlot
	[
		SNew(SBorder).BorderImage(Ui::Box()).BorderBackgroundColor(Ui::Raised).Padding(FMargin(12, 8))
		[
			SNew(STextBlock).Font(Ui::Font()).AutoWrapText(true)
			.Text_Lambda([this] { return FText::FromString(Screens->GetPawn().Message); })
			.ColorAndOpacity_Lambda([this] { return FSlateColor(bFailed ? Ui::Blocked : Ui::Text); })
		]
	];
}

void SBlueprintMessage::Hear(const FJsonObject& Reply)
{
	const FString Is = Reply.GetStringField(TEXT("is"));
	// All but the last are asked for by the screens themselves, and may come after something that wasn't read yet. That one is news.
	if (Screens->Shown() == Mine && (Is == TEXT("about") || Is == TEXT("worlds") || Is == TEXT("machine") || Is == TEXT("deleted"))) return;
	bFailed = Screens->Shown() == Mine && Is == TEXT("failed");
	if (!bFailed) Old = Screens->GetPawn().Message;
}

bool SBlueprintMessage::HasNews() const
{
	// The helper can also stop, or not start at all, and that is no reply.
	return bFailed || !Screens->GetPawn().Message.Equals(Old);
}

void SBlueprintGradient::Construct(const FArguments& InArgs, TFunction<TArray<FLinearColor>()> InColors)
{
	Colors = MoveTemp(InColors);
}

int32 SBlueprintGradient::OnPaint(const FPaintArgs& Args, const FGeometry& Geometry, const FSlateRect& Culling, FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle& Look, bool bParentEnabled) const
{
	const TArray<FLinearColor> Now = Colors();
	const FVector2f Size = Geometry.GetLocalSize();
	TArray<FSlateGradientStop> Stops;
	for (int32 I = 0; I < Now.Num(); ++I) Stops.Emplace(Size * (float(I) / (Now.Num() - 1)), Now[I]);
	// Slate means the lines of equal colour, so this runs from left to right.
	FSlateDrawElement::MakeGradient(Out, Layer, Geometry.ToPaintGeometry(), MoveTemp(Stops), Orient_Vertical, ESlateDrawEffect::None, FVector4f(4, 4, 4, 4));
	return Layer;
}

FReply SBlueprintScreen::OnMouseButtonDown(const FGeometry& Geometry, const FPointerEvent& Event)
{
	return FReply::Handled().SetUserFocus(AsShared());
}

FReply SBlueprintScreen::OnPreviewKeyDown(const FGeometry& Geometry, const FKeyEvent& Event)
{
	const bool bEscape = Event.GetKey() == EKeys::Escape;
	if (!bEscape && Event.GetKey() != Shortcuts::Save) return FReply::Unhandled();
	// A key that is still held from the room, where it opened this screen, isn't meant for the screen.
	if (!Event.IsRepeat()) bEscape ? Escape() : ControlS();
	return FReply::Handled();
}

void SBlueprintScreen::FocusSoon(const TSharedPtr<SWidget>& Widget)
{
	// The root may give the keyboard to the whole screen in this same frame, so this waits for the next.
	RegisterActiveTimer(0, FWidgetActiveTimerDelegate::CreateLambda([Weak = TWeakPtr<SWidget>(Widget ? Widget : TSharedPtr<SWidget>(AsShared()))](double, float)
	{
		if (const TSharedPtr<SWidget> To = Weak.Pin()) FSlateApplication::Get().SetKeyboardFocus(To, EFocusCause::SetDirectly);
		return EActiveTimerReturnType::Stop;
	}));
}
