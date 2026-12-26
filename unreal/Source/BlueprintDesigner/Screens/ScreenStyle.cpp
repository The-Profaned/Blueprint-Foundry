#include "ScreenStyle.h"

#include "Async/Async.h"
#include "Brushes/SlateRoundedBoxBrush.h"
#include "Engine/Texture2D.h"
#include "ImageCore.h"
#include "ImageUtils.h"
#include "Misc/FileHelper.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Styling/CoreStyle.h"
#include "Widgets/Layout/SBorder.h"
#include "PlaySettings.h"
#include "Widgets/Layout/SDPIScaler.h"
#include "Widgets/SToolTip.h"
#include "Widgets/Text/STextBlock.h"

namespace
{
FLinearColor Hex(const TCHAR* Code, float Alpha = 1)
{
	return FLinearColor(FColor::FromHex(Code)).CopyWithNewOpacity(Alpha);
}

constexpr float Round = 4;

FSlateBrush Filled(const FLinearColor& Color, const FLinearColor& EdgeColor = FLinearColor::Transparent)
{
	return FSlateRoundedBoxBrush(Color, Round, EdgeColor, EdgeColor.A > 0 ? 1.0f : 0.0f);
}

TSharedPtr<FJsonObject> ReadJson(const FString& File)
{
	FString Text;
	TSharedPtr<FJsonObject> Json;
	if (FFileHelper::LoadFileToString(Text, *File)) FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), Json);
	return Json;
}

/** From the list of the full looks: `swatches` by class path, each with a number in `slots` or a colour of its own. */
TMap<FString, FPaintColors> ReadPaints(const FJsonObject& Looks)
{
	const auto Color = [](const FJsonObject& From, const TCHAR* Field) -> TOptional<FLinearColor>
	{
		const TArray<TSharedPtr<FJsonValue>>* N;
		if (!From.TryGetArrayField(Field, N) || N->Num() < 3) return {};
		return FLinearColor((*N)[0]->AsNumber(), (*N)[1]->AsNumber(), (*N)[2]->AsNumber());
	};
	TMap<FString, FPaintColors> Paints;
	const TSharedPtr<FJsonObject>* Swatches;
	const TArray<TSharedPtr<FJsonValue>>* Slots;
	if (!Looks.TryGetObjectField(TEXT("swatches"), Swatches) || !Looks.TryGetArrayField(TEXT("slots"), Slots)) return Paints;
	for (const auto& [Path, Value] : (*Swatches)->Values)
	{
		const FJsonObject& Swatch = *Value->AsObject();
		int32 Slot = INDEX_NONE;
		Swatch.TryGetNumberField(TEXT("id"), Slot);
		TOptional<FLinearColor> Primary = Color(Swatch, TEXT("color")), Secondary = Primary;
		if (!Primary && Slots->IsValidIndex(Slot))
		{
			Primary = Color(*(*Slots)[Slot]->AsObject(), TEXT("primary"));
			Secondary = Color(*(*Slots)[Slot]->AsObject(), TEXT("secondary"));
		}
		if (Primary) Paints.Add(FString(*Path), {*Primary, Secondary.Get(*Primary)});
	}
	return Paints;
}

FButtonStyle MakeButton(const FSlateBrush& Normal, const FSlateBrush& Hovered, const FSlateBrush& Pressed, const FLinearColor& Text)
{
	return FButtonStyle()
		.SetNormal(Normal).SetHovered(Hovered).SetPressed(Pressed).SetDisabled(Filled(Hex(TEXT("18212B"), 0.5f)))
		.SetNormalForeground(Text).SetHoveredForeground(Text).SetPressedForeground(Text).SetDisabledForeground(Hex(TEXT("5C6B7A")))
		.SetNormalPadding(FMargin(12, 6)).SetPressedPadding(FMargin(12, 6));
}
}

namespace Ui
{
const FLinearColor Shade = Hex(TEXT("05080C"), 0.55f);
const FLinearColor Panel = Hex(TEXT("0E141B"), 0.94f), Raised = Hex(TEXT("1B2530")), Line = Hex(TEXT("2F3E4D"));
const FLinearColor Text = Hex(TEXT("E8EEF4")), Muted = Hex(TEXT("93A4B5"));
const FLinearColor Accent = Hex(TEXT("57B8FF"));
const FLinearColor Warning = Hex(TEXT("F2C230")), Blocked = Hex(TEXT("FF6257"));

FSlateFontInfo Font(int32 Size, bool bBold)
{
	return FCoreStyle::GetDefaultFontStyle(bBold ? "Bold" : "Regular", Size);
}

const FSlateBrush* Box()
{
	static const FSlateBrush Brush = Filled(FLinearColor::White);
	return &Brush;
}

const FSlateBrush* Edge(bool bChosen)
{
	// Slate leaves the colour of an outline as it is, so each colour is a brush.
	static const FSlateBrush Quiet = FSlateRoundedBoxBrush(FLinearColor::Transparent, Round, Line, 2.0f), Chosen = FSlateRoundedBoxBrush(FLinearColor::Transparent, Round, Accent, 2.0f);
	return bChosen ? &Chosen : &Quiet;
}

const FButtonStyle& Button()
{
	static const FButtonStyle Style = MakeButton(Filled(Raised, Line), Filled(Line, Accent), Filled(Panel, Accent), Text);
	return Style;
}

const FButtonStyle& MainButton()
{
	static const FButtonStyle Style = MakeButton(Filled(Accent), Filled(Hex(TEXT("8CCFFF"))), Filled(Hex(TEXT("3A9BE0"))), Hex(TEXT("06121C")));
	return Style;
}

const FButtonStyle& FlatButton()
{
	static const FButtonStyle Style = MakeButton(Filled(FLinearColor::Transparent), Filled(Raised), Filled(Line), Text)
		.SetNormalPadding(0).SetPressedPadding(0);
	return Style;
}

const FEditableTextBoxStyle& Field()
{
	static const FEditableTextBoxStyle Style = FEditableTextBoxStyle()
		.SetTextStyle(FTextBlockStyle(FCoreStyle::Get().GetWidgetStyle<FTextBlockStyle>("NormalText")).SetFont(Font()).SetColorAndOpacity(Text))
		.SetBackgroundImageNormal(Filled(Hex(TEXT("080C11")), Line))
		.SetBackgroundImageHovered(Filled(Hex(TEXT("080C11")), Muted))
		.SetBackgroundImageFocused(Filled(Hex(TEXT("080C11")), Accent))
		.SetBackgroundImageReadOnly(Filled(Panel, Line))
		.SetForegroundColor(Text).SetFocusedForegroundColor(Text).SetReadOnlyForegroundColor(Muted)
		.SetBackgroundColor(FLinearColor::White)
		.SetPadding(FMargin(10, 7));
	return Style;
}

const FScrollBarStyle& ScrollBar()
{
	static const FScrollBarStyle Style = FScrollBarStyle()
		.SetNormalThumbImage(Filled(Line)).SetHoveredThumbImage(Filled(Muted)).SetDraggedThumbImage(Filled(Accent))
		.SetVerticalBackgroundImage(Filled(FLinearColor::Transparent)).SetHorizontalBackgroundImage(Filled(FLinearColor::Transparent));
	return Style;
}

TSharedRef<IToolTip> Tip(const FText& Words)
{
	return SNew(SToolTip).BorderImage(FStyleDefaults::GetNoBrush()).TextMargin(0)
		[ SNew(SDPIScaler).DPIScale_Lambda([] { return FPlaySettings::Scale(FPlaySettings::Get().TipSize); }) [ SNew(SBorder).BorderImage(Box()).BorderBackgroundColor(Line).Padding(FMargin(10, 6)) [ Label(Words) ] ] ];
}

TSharedRef<STextBlock> Label(const TAttribute<FText>& Words, int32 Size, const FLinearColor& Color, bool bBold)
{
	return SNew(STextBlock).Text(Words).Font(Font(Size, bBold)).ColorAndOpacity(Color);
}
}

void FPictures::Learn(const FString& InFolder, const TSharedPtr<FJsonObject>& PartFiles, const FString& LooksFolder)
{
	Folder = InFolder;
	if (PartFiles)
		for (const auto& [Type, Value] : PartFiles->Values)
		{
			const TSharedPtr<FJsonObject>* Files;
			FString File;
			if (Value->TryGetObject(Files) && (*Files)->TryGetStringField(TEXT("icon"), File)) PartPictures.Add(FString(*Type), File);
		}
	if (const TSharedPtr<FJsonObject> Files = ReadJson(Folder / TEXT("pictures.json")))
		for (const auto& [Path, File] : Files->Values) Textures.Add(FString(*Path), File->AsString());
	Async(EAsyncExecution::ThreadPool, [Weak = AsWeak(), File = LooksFolder / TEXT("parts.json")]
	{
		const TSharedPtr<FJsonObject> Looks = ReadJson(File);
		if (!Looks) return;
		AsyncTask(ENamedThreads::GameThread, [Weak, Read = ReadPaints(*Looks)]() mutable
		{
			if (const TSharedPtr<FPictures> This = Weak.Pin()) This->Paints = MoveTemp(Read);
		});
	});
}

const FSlateBrush* FPictures::Part(const FString& Type, int32 Size)
{
	return Load(PartPictures.FindRef(Type), Size);
}

const FSlateBrush* FPictures::Texture(const FString& Path, int32 Size)
{
	return Load(Textures.FindRef(Path), Size);
}

const FSlateBrush* FPictures::Load(const FString& File, int32 Size)
{
	if (File.IsEmpty()) return FStyleDefaults::GetNoBrush();
	const FString Key = FString::Printf(TEXT("%s|%d"), *File, Size);
	if (const TSharedRef<FSlateBrush>* Known = Brushes.Find(Key)) return &Known->Get();
	const TSharedRef<FSlateBrush> Brush = MakeShared<FSlateBrush>();
	Brush->DrawAs = ESlateBrushDrawType::NoDrawType;
	Brush->ImageSize = FVector2f(Size, Size);
	Brushes.Add(Key, Brush);
	Async(EAsyncExecution::ThreadPool, [Weak = AsWeak(), Brush, Path = Folder / File, Size]
	{
		FImage Image;
		if (!FImageUtils::LoadImage(*Path, Image)) return;
		// Slate shrinks without smoothing, which looks jagged from much larger pictures.
		if (const int32 Longest = FMath::Max(Image.SizeX, Image.SizeY); Longest > Size)
		{
			FImage Smaller;
			Image.ResizeTo(Smaller, FMath::Max(1, Image.SizeX * Size / Longest), FMath::Max(1, Image.SizeY * Size / Longest), ERawImageFormat::BGRA8, EGammaSpace::sRGB);
			Image = MoveTemp(Smaller);
		}
		AsyncTask(ENamedThreads::GameThread, [Weak, Brush, Image = MoveTemp(Image)]
		{
			const TSharedPtr<FPictures> This = Weak.Pin();
			UTexture2D* Texture = This ? FImageUtils::CreateTexture2DFromImage(Image) : nullptr;
			if (!Texture) return;
			This->Loaded.Add(Texture);
			Brush->SetResourceObject(Texture);
			Brush->ImageSize = FVector2f(Image.SizeX, Image.SizeY);
			Brush->DrawAs = ESlateBrushDrawType::Image;
		});
	});
	return &Brush.Get();
}

void FPictures::AddReferencedObjects(FReferenceCollector& Collector)
{
	Collector.AddReferencedObjects(Loaded);
}
