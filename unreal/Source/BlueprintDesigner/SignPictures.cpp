#include "SignPictures.h"

#include "Engine/StaticMesh.h"
#include "Engine/Texture2D.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Fonts/CompositeFont.h"
#include "GameModels.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/SecureHash.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "Slate/WidgetRenderer.h"
#include "Styling/SlateTypes.h"
#include "TextureResource.h"
#include "Widgets/Colors/SColorBlock.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SConstraintCanvas.h"
#include "Widgets/Layout/SScaleBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/SNullWidget.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/SRichTextBlock.h"
#include "Widgets/Text/STextBlock.h"

DEFINE_LOG_CATEGORY_STATIC(LogSignPictures, Log, All);

namespace
{
using FJson = TSharedPtr<FJsonObject>;
const TCHAR* const Behind = TEXT("{BG}");

FJson Child(const FJson& Of, const FString& Name)
{
	const FJson* Found;
	return Of && Of->TryGetObjectField(Name, Found) ? *Found : nullptr;
}

/** As many numbers as the field has, up to four. */
FVector4 Numbers(const FJsonObject& Of, const TCHAR* Name, const FVector4& Otherwise = FVector4(0, 0, 0, 0))
{
	FVector4 Found = Otherwise;
	const TArray<TSharedPtr<FJsonValue>>* N;
	if (Of.TryGetArrayField(Name, N))
		for (int32 I = 0; I < FMath::Min(N->Num(), 4); ++I) Found[I] = (*N)[I]->AsNumber();
	return Found;
}

FLinearColor Color(const FJsonObject& Of, const TCHAR* Name, const FLinearColor& Otherwise)
{
	return FLinearColor(FVector4f(Numbers(Of, Name, FVector4(FVector4f(Otherwise)))));
}

FMargin Sides(const FJsonObject& Of, const TCHAR* Name)
{
	const FVector4 N = Numbers(Of, Name);
	return FMargin(N.X, N.Y, N.Z, N.W);
}

/** Which of the sign's elements a widget of the layout shows. Empty for none. */
FString KeyOf(const FJson& Layout, const TCHAR* Map, const FString& Widget)
{
	if (const FJson Known = Child(Layout, Map))
		for (const auto& [Key, Value] : Known->Values)
			if (FString Name; Value->TryGetString(Name) && Name == Widget) return FString(*Key);
	return FString();
}

bool Lists(const FJson& Layout, const TCHAR* Field, const FString& Widget)
{
	const TArray<TSharedPtr<FJsonValue>>* Names;
	return Layout->TryGetArrayField(Field, Names) && Names->ContainsByPredicate([&Widget](const TSharedPtr<FJsonValue>& Each) { FString Name; return Each->TryGetString(Name) && Name == Widget; });
}

UMaterialInstanceDynamic* MakeFace(UObject* Outer)
{
	return UMaterialInstanceDynamic::Create(LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Sign.M_Sign")), Outer);
}

EHorizontalAlignment Across(const FJsonObject& Slot)
{
	const FString Way = Slot.GetStringField(TEXT("across"));
	return Way == TEXT("HAlign_Left") ? HAlign_Left : Way == TEXT("HAlign_Center") ? HAlign_Center : Way == TEXT("HAlign_Right") ? HAlign_Right : HAlign_Fill;
}

EVerticalAlignment Down(const FJsonObject& Slot)
{
	const FString Way = Slot.GetStringField(TEXT("down"));
	return Way == TEXT("VAlign_Top") ? VAlign_Top : Way == TEXT("VAlign_Center") ? VAlign_Center : Way == TEXT("VAlign_Bottom") ? VAlign_Bottom : VAlign_Fill;
}
}

void USignPictures::Open(UGameModels* InModels)
{
	Models = InModels;
	const FString Folder = Models->InFolder();
	FString Text;
	if (!FFileHelper::LoadFileToString(Text, *(Folder / TEXT("signs.json"))) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Text), List)) return;
	if (const FJson Pictures = Child(List, TEXT("textures"))) Models->AddTextures(*Pictures);
	// shortcut: only the letters Open Sans has. The game falls back on Noto Sans for Asian ones, which can be added here when someone needs them.
	const TSharedRef<FStandaloneCompositeFont> Made = MakeShared<FStandaloneCompositeFont>();
	for (const TCHAR* Face : {TEXT("Regular"), TEXT("SemiBold"), TEXT("Bold")})
		Made->DefaultTypeface.Fonts.Emplace(Face, Folder / FString::Printf(TEXT("fonts/OpenSans-%s.ttf"), Face), EFontHinting::Default, EFontLoadingPolicy::LazyLoad);
	Font = Made;
}

FJson USignPictures::Icon(int32 Id) const
{
	return Child(Child(List, TEXT("icons")), FString::FromInt(Id));
}

bool USignPictures::Read(const FString& Type, const FJsonObject& Sign, FLook& Look) const
{
	const FJson Kind = Child(Child(List, TEXT("types")), Type);
	if (!Kind) return false;
	FString Layout = Kind->GetStringField(TEXT("layout"));
	Sign.TryGetStringField(TEXT("layout"), Layout);
	Look.Layout = Child(Child(List, TEXT("layouts")), Layout);
	if (!Look.Layout)
	{
		UE_LOG(LogSignPictures, Warning, TEXT("No layout called %s"), *Layout);
		return false;
	}
	const FVector4 Size = Numbers(*Kind, TEXT("size"));
	Look.Size = FVector2D(Size.X, Size.Y);
	Look.Foreground = Color(Sign, TEXT("foreground"), Color(*Kind, TEXT("foreground"), FLinearColor::White));
	Look.Background = Color(Sign, TEXT("background"), Color(*Kind, TEXT("background"), FLinearColor::Black));
	Look.Auxiliary = Color(Sign, TEXT("auxiliary"), Color(*Kind, TEXT("auxiliary"), FLinearColor::Black));
	if (const FJson New = Child(Kind, TEXT("texts")))
		for (const auto& [Name, Value] : New->Values) Look.Texts.Add(FString(*Name), Value->AsString());
	if (const FJson New = Child(Kind, TEXT("icons")))
		for (const auto& [Name, Value] : New->Values)
			if (!Value->IsNull()) Look.Icons.Add(FString(*Name), int32(Value->AsNumber()));
	const FJson* Found;
	if (Sign.TryGetObjectField(TEXT("texts"), Found))
		for (const auto& [Name, Value] : (*Found)->Values) Look.Texts.Add(FString(*Name), Value->AsString());
	if (Sign.TryGetObjectField(TEXT("icons"), Found))
		for (const auto& [Name, Value] : (*Found)->Values) Look.Icons.Add(FString(*Name), int32(Value->AsNumber()));
	return true;
}

TSharedPtr<SWidget> USignPictures::Preview(const FString& Type, const FJsonObject& Sign, const FVector2D& Within)
{
	FLook Look;
	if (!Read(Type, Sign, Look)) return nullptr;
	const float Scale = FMath::Min(Within.X / Look.Size.X, Within.Y / Look.Size.Y);
	return SNew(SBox).WidthOverride(Look.Size.X * Scale).HeightOverride(Look.Size.Y * Scale)
	[
		SNew(SScaleBox).Stretch(EStretch::UserSpecified).UserSpecifiedScale(Scale)
		[
			SNew(SBox).WidthOverride(Look.Size.X).HeightOverride(Look.Size.Y).Clipping(EWidgetClipping::ClipToBounds)
			[
				SNew(SOverlay)
				+ SOverlay::Slot() [ SNew(SColorBlock).Color(Look.Background.GetClamped().CopyWithNewOpacity(1)) ]
				+ SOverlay::Slot() [ Widget(*Child(Look.Layout, TEXT("root")), Look) ]
			]
		]
	];
}

void USignPictures::Dress(TArray<FPartDraw>& Draws, const FString& Type, const FJsonObject& Sign)
{
	FLook Look;
	if (!Read(Type, Sign, Look)) return;
	const FVector4 Pixels = Numbers(*Child(Child(List, TEXT("types")), Type), TEXT("picture"));
	// How bright a new sign is and that it doesn't shine is what the game's own menu goes back to.
	double Glow = 1, Gloss = 0;
	Sign.TryGetNumberField(TEXT("glow"), Glow);
	Sign.TryGetNumberField(TEXT("gloss"), Gloss);

	FString Key;
	const TSharedRef<TJsonWriter<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>> Writer = TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Key);
	FJsonSerializer::Serialize(MakeShared<FJsonObject>(Sign), Writer);
	TObjectPtr<UMaterialInstanceDynamic>& Face = FaceFor(Type + Key);
	if (!Face)
	{
		// shortcut: pictures are kept for good. Drop the unused ones here if someone ever edits thousands of signs in one go.
		Face = Draw(Look, FIntPoint(Pixels.X, Pixels.Y));
		Face->SetScalarParameterValue(TEXT("Strength"), Glow);
		Face->SetScalarParameterValue(TEXT("Gloss"), Gloss);
	}
	for (FPartDraw& Draw : Draws)
		if (Draw.bFace) Draw.Materials = {Face};
}

TObjectPtr<UMaterialInstanceDynamic>& USignPictures::FaceFor(const FString& Key)
{
	return Faces.FindOrAdd(FSHA1::HashBuffer(*Key, Key.Len() * sizeof(TCHAR)).ToString());
}

bool USignPictures::IsPlain(const FLook& Look) const
{
	const FJson Images = Child(Look.Layout, TEXT("images"));
	if (!Look.Foreground.Equals(Look.Background) || !Images) return false;
	for (const auto& [Name, Widget] : Images->Values)
	{
		const FString Key(*Name);
		if (Widget->IsNull()) continue;
		const int32* Id = Look.Icons.Find(Key);
		const FJson Shown = Id ? Icon(*Id) : nullptr;
		if (!Shown) return false;
		FString Picture;
		if (Shown->TryGetStringField(TEXT("texture"), Picture) && Picture.EndsWith(TEXT("TXUI_MIcon_None"))) continue;
		if (!Shown->GetBoolField(TEXT("tinted")) || (Key.Contains(Behind) && !Look.Auxiliary.Equals(Look.Background))) return false;
	}
	return true;
}

TArray<UMaterialInterface*> USignPictures::ButtonFaces(const FJsonObject& Button, const FLinearColor& Light)
{
	const FLinearColor Tint = Color(Button, TEXT("color"), FLinearColor::White);
	const int32 Id = Button.GetIntegerField(TEXT("icon"));
	const FJson Known = Icon(Id);
	FString Path;
	UTexture* Shown = Known && Known->TryGetStringField(TEXT("texture"), Path) ? Models->Texture(Path) : nullptr;
	// Kept as a pointer, because the next face can move the list that they are in.
	UMaterialInstanceDynamic* Rim = FaceFor(TEXT("button ") + Light.ToString());
	if (!Rim)
	{
		Rim = FaceFor(TEXT("button ") + Light.ToString()) = MakeFace(this);
		Rim->SetVectorParameterValue(TEXT("Wash"), Light);
	}
	if (!Shown) return {Rim, Rim};
	TObjectPtr<UMaterialInstanceDynamic>& Face = FaceFor(FString::Printf(TEXT("button %s %d %s"), *Light.ToString(), Id, *Tint.ToString()));
	const TSharedRef<FSlateBrush> Brush = MakeShared<FSlateBrush>();
	Brush->SetResourceObject(Shown);
	if (!Face) Face = Print(SNew(SImage).Image_Lambda([Brush]() -> const FSlateBrush* { return &*Brush; })
		.ColorAndOpacity(Known->GetBoolField(TEXT("tinted")) ? Tint : FLinearColor::White), FIntPoint(128, 128), 1, Light);
	return {Face, Rim};
}

void USignPictures::Label(TArray<FPartDraw>& Draws, const FString& Type, const FJsonObject& Part)
{
	UStaticMesh* Plate = Font ? Models->Mesh(TEXT("/Engine/BasicShapes/Plane.Plane")) : nullptr;
	if (!Plate) return;
	const auto Add = [Plate, &Draws](UMaterialInstanceDynamic* Face, const FVector4& At, const FVector2D& Size)
	{
		FPartDraw& Draw = Draws.AddDefaulted_GetRef();
		Draw.Mesh = Plate;
		Draw.Materials = {Face};
		// The plane lies on its back, with the top of the picture at its -Y.
		const FQuat Upright(FMatrix(FVector(0, -1, 0), FVector(0, 0, -1), FVector(1, 0, 0), FVector::ZeroVector));
		Draw.At = FTransform(FRotator(0, At.W, 0).Quaternion() * Upright, FVector(At), FVector(Size / 100, 1));
	};
	const auto Letters = [this](const TCHAR* Face, float Size, const FLinearColor& Color, const FString& Text)
	{
		return SNew(STextBlock).Font(FSlateFontInfo(Font, Size, Face)).ColorAndOpacity(Color).Text(FText::FromString(Text));
	};
	const TArray<TSharedPtr<FJsonValue>>* Labels;
	if (Part.TryGetArrayField(TEXT("labels"), Labels))
		for (const TSharedPtr<FJsonValue>& Each : *Labels)
		{
			const FJsonObject& Of = *Each->AsObject();
			const FString Text = Of.GetStringField(TEXT("text"));
			const FVector4 Wide = Numbers(Of, TEXT("size"));
			const FVector2D Size(Wide.X, Wide.Y);
			const FIntPoint Pixels = (Size * 6).IntPoint();
			TObjectPtr<UMaterialInstanceDynamic>& Face = FaceFor(FString::Printf(TEXT("%d %d %s"), Pixels.X, Pixels.Y, *Text));
			// shortcut: that a line is as high as its plate, or smaller when the name is long, is matched by eye.
			if (!Face) Face = Print(SNew(SScaleBox).Stretch(EStretch::ScaleToFit)[Letters(TEXT("Regular"), 40, FLinearColor::White, Text)], Pixels, 1, FLinearColor::Black);
			Add(Face, Numbers(Of, TEXT("at")), Size);
		}
	const TArray<TSharedPtr<FJsonValue>>* Buttons;
	UStaticMesh* Button = Part.TryGetArrayField(TEXT("buttons"), Buttons)
		? Models->Mesh(TEXT("/Game/FactoryGame/Buildable/Factory/Elevator/Mesh/SM_ElevatorButton_01.SM_ElevatorButton_01")) : nullptr;
	if (Button)
		for (const TSharedPtr<FJsonValue>& Each : *Buttons)
		{
			const FJsonObject& Of = *Each->AsObject();
			FPartDraw& Draw = Draws.AddDefaulted_GetRef();
			Draw.Mesh = Button;
			Draw.Materials = ButtonFaces(Of, Color(Of, TEXT("light"), FLinearColor::White));
			const TArray<TSharedPtr<FJsonValue>>& At = Of.GetArrayField(TEXT("at"));
			const auto N = [&At](int32 I) { return At[I]->AsNumber(); };
			Draw.At = FTransform(FQuat(N(3), N(4), N(5), N(6)), FVector(N(0), N(1), N(2)));
		}
	if (!Type.EndsWith(TEXT(".Build_ConveyorMonitor_C"))) return;
	TObjectPtr<UMaterialInstanceDynamic>& Face = FaceFor(Type);
	if (!Face)
	{
		// The game's own layout and numbers. Nothing runs in a blueprint, so it has counted nothing yet.
		const FLinearColor Color(0.783538f, 0.291771f, 0.057806f);
		Face = Print(SNew(SVerticalBox)
			+ SVerticalBox::Slot().FillHeight(1)
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center)
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth().Padding(0, -18, 0, -8)[Letters(TEXT("Bold"), 44, Color, TEXT("0"))]
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Bottom).Padding(0, 0, 0, 1)[Letters(TEXT("Regular"), 20, Color, TEXT("/min"))]
			]
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0, -5, 0, 0)
			[
				SNew(SHorizontalBox)
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0, 0, 5, 0)[Letters(TEXT("Regular"), 12, Color, TEXT("Calibrating:"))]
				+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
				[
					SNew(SBox).WidthOverride(150).HeightOverride(13)
					[
						SNew(SOverlay)
						+ SOverlay::Slot()[SNew(SColorBlock).Color(Color)]
						+ SOverlay::Slot().Padding(2)[SNew(SColorBlock).Color(FLinearColor::Black)]
					]
				]
			]
			+ SVerticalBox::Slot().FillHeight(1), FIntPoint(1050, 270), 3, FLinearColor::Black);
	}
	Add(Face, FVector4(0, -114, 38, -90), FVector2D(140, 36));
	Add(Face, FVector4(0, 114, 37, 90), FVector2D(140, 36));
}

UMaterialInstanceDynamic* USignPictures::Draw(const FLook& Look, const FIntPoint& Pixels)
{
	if (IsPlain(Look))
	{
		// Colors can be brighter than a picture can hold, and such signs are used as lamps.
		UMaterialInstanceDynamic* Face = MakeFace(this);
		Face->SetVectorParameterValue(TEXT("Wash"), Look.Background);
		return Face;
	}
	return Print(Widget(*Child(Look.Layout, TEXT("root")), Look), Pixels, Pixels.X / Look.Size.X, Look.Background);
}

UMaterialInstanceDynamic* USignPictures::Print(const TSharedRef<SWidget>& Shown, const FIntPoint& Pixels, float Scale, const FLinearColor& Under)
{
	UMaterialInstanceDynamic* Face = MakeFace(this);
	UTextureRenderTarget2D* Target = NewObject<UTextureRenderTarget2D>(Face);
	Target->ClearColor = Under.GetClamped().CopyWithNewOpacity(1);
	Target->RenderTargetFormat = RTF_RGBA8_SRGB;
	Target->AddressX = Target->AddressY = TA_Clamp;
	Target->bAutoGenerateMips = true;
	Target->MipsSamplerFilter = TF_Bilinear;
	Target->Filter = TF_Trilinear;
	Target->InitAutoFormat(Pixels.X, Pixels.Y);
	Target->UpdateResourceImmediate(true);
	FWidgetRenderer* Renderer = new FWidgetRenderer(false, false);
	Renderer->DrawWidget(Target, Shown, Scale, FVector2D(Pixels), 0);
	Target->UpdateResourceImmediate(false);
	BeginCleanup(Renderer);
	FlushRenderingCommands();
	Face->SetTextureParameterValue(TEXT("Albedo"), Target);
	return Face;
}

TSharedRef<SWidget> USignPictures::Widget(const FJsonObject& Of, const FLook& Look)
{
	const FString Kind = Of.GetStringField(TEXT("kind"));
	if (Kind == TEXT("Image")) return Image(Of, Look);
	if (Kind == TEXT("RichTextBlock")) return Text(Of, Look);
	const TArray<TSharedPtr<FJsonValue>>* Children;
	if (!Of.TryGetArrayField(TEXT("children"), Children)) return SNullWidget::NullWidget;

	const TSharedRef<SConstraintCanvas> Canvas = SNew(SConstraintCanvas);
	const TSharedRef<SVerticalBox> Column = SNew(SVerticalBox);
	const TSharedRef<SHorizontalBox> Row = SNew(SHorizontalBox);
	const TSharedRef<SOverlay> Stack = SNew(SOverlay);
	for (const TSharedPtr<FJsonValue>& Each : *Children)
	{
		const FJsonObject& Inner = *Each->AsObject();
		const FJsonObject& Slot = *Inner.GetObjectField(TEXT("slot"));
		const TSharedRef<SWidget> Made = Widget(Inner, Look);
		if (Kind == TEXT("CanvasPanel"))
		{
			const FVector4 Ends = Numbers(Slot, TEXT("anchors")), Middle = Numbers(Slot, TEXT("alignment"));
			Canvas->AddSlot().Offset(Sides(Slot, TEXT("offset"))).Anchors(FAnchors(Ends.X, Ends.Y, Ends.Z, Ends.W)).Alignment(FVector2D(Middle.X, Middle.Y)).AutoSize(Slot.GetBoolField(TEXT("auto")))[Made];
		}
		else if (Kind == TEXT("VerticalBox"))
		{
			SVerticalBox::FScopedWidgetSlotArguments New = Column->AddSlot();
			New.HAlign(Across(Slot)).VAlign(Down(Slot)).Padding(Sides(Slot, TEXT("padding")))[Made];
			if (Slot.GetBoolField(TEXT("fill"))) New.FillHeight(1);
			else New.AutoHeight();
		}
		else if (Kind == TEXT("HorizontalBox"))
		{
			SHorizontalBox::FScopedWidgetSlotArguments New = Row->AddSlot();
			New.HAlign(Across(Slot)).VAlign(Down(Slot)).Padding(Sides(Slot, TEXT("padding")))[Made];
			if (Slot.GetBoolField(TEXT("fill"))) New.FillWidth(1);
			else New.AutoWidth();
		}
		else Stack->AddSlot().HAlign(Across(Slot)).VAlign(Down(Slot)).Padding(Sides(Slot, TEXT("padding")))[Made];
	}
	if (Kind == TEXT("CanvasPanel")) return Canvas;
	if (Kind == TEXT("VerticalBox")) return Column;
	if (Kind == TEXT("HorizontalBox")) return Row;
	return Stack;
}

TSharedRef<SWidget> USignPictures::Image(const FJsonObject& Of, const FLook& Look)
{
	const FString Name = Of.GetStringField(TEXT("name")), Key = KeyOf(Look.Layout, TEXT("images"), Name);
	const FJsonObject& Drawn = *Of.GetObjectField(TEXT("brush"));
	const FLinearColor Own = Lists(Look.Layout, TEXT("backgroundColored"), Name) ? Look.Background : Look.Foreground;
	const TSharedRef<FSlateBrush> Brush = MakeShared<FSlateBrush>();
	const FVector4 Size = Numbers(Drawn, TEXT("size"));
	Brush->ImageSize = FVector2f(Size.X, Size.Y);
	Brush->Margin = Sides(Drawn, TEXT("margin"));
	Brush->DrawAs = Drawn.GetBoolField(TEXT("box")) ? ESlateBrushDrawType::Box : ESlateBrushDrawType::Image;
	// The widget keeps the brush, which it would only point to otherwise.
	const auto Painted = [Brush](const FLinearColor& Tint) { return SNew(SImage).Image_Lambda([Brush]() -> const FSlateBrush* { return &*Brush; }).ColorAndOpacity(Tint); };

	FString Picture;
	Drawn.TryGetStringField(TEXT("texture"), Picture);
	FLinearColor Tint = Own;
	const bool bBehind = Key.Contains(Behind);
	if (!Key.IsEmpty())
	{
		const int32* Id = Look.Icons.Find(Key);
		const FJson Shown = Id ? Icon(*Id) : nullptr;
		if (Id && !Shown) return SNullWidget::NullWidget;
		if (Shown)
		{
			Picture.Empty();
			Shown->TryGetStringField(TEXT("texture"), Picture);
			Tint = !Shown->GetBoolField(TEXT("tinted")) ? FLinearColor::White : bBehind ? Look.Auxiliary : Own;
		}
		else if (bBehind) return SNullWidget::NullWidget;
		else Tint = FLinearColor::White;
		if (bBehind) Brush->Tiling = ESlateBrushTileType::Both;
		if (const FJson Rule = Child(Shown, TEXT("numbers")))
		{
			const auto Get = [&Rule](const TCHAR* Field, double Otherwise) { Rule->TryGetNumberField(Field, Otherwise); return Otherwise; };
			const FVector2D Tile(Get(TEXT("TileWidth"), 100), Get(TEXT("TileHeight"), 100));
			Brush->Tiling = ESlateBrushTileType::NoTile;
			if (Picture.IsEmpty())
			{
				Brush->SetResourceObject(Formula(int32(Get(TEXT("BackgroundType"), 0)), Get(TEXT("VerticalOffset"), 0)));
				return Painted(Tint);
			}
			if (bBehind && Get(TEXT("FillMode"), 0) == 0)
			{
				Brush->Tiling = ESlateBrushTileType::Both;
				Brush->ImageSize = FVector2f(Tile);
			}
			else if (bBehind)
			{
				// One picture in the middle, as large as fits.
				const FVector2D Fits = Tile * FMath::Min(Look.Size.X / Tile.X, Look.Size.Y / Tile.Y) * Get(TEXT("FitScale"), 1);
				Brush->ImageSize = FVector2f(Fits);
				Brush->SetResourceObject(Models->Texture(Picture));
				return SNew(SOverlay) + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)[Painted(Tint)];
			}
		}
	}
	UTexture* Used = Models->Texture(Picture);
	if (!Used) return SNullWidget::NullWidget;
	Brush->SetResourceObject(Used);
	return Painted(Tint);
}

TSharedRef<SWidget> USignPictures::Text(const FJsonObject& Of, const FLook& Look) const
{
	const FString Name = Of.GetStringField(TEXT("name"));
	const FJsonObject& Style = *Of.GetObjectField(TEXT("text"));
	const FString* Shown = Look.Texts.Find(KeyOf(Look.Layout, TEXT("texts"), Name));
	const FString Way = Style.GetStringField(TEXT("justify"));
	double Wrap = Style.GetNumberField(TEXT("wrap"));
	// Wider signs borrow the layouts of narrower ones, and have that much more room for a line.
	if (Wrap != 0) Wrap += Look.Size.X - Numbers(*Look.Layout, TEXT("size")).X;
	const FTextBlockStyle Letters = FTextBlockStyle()
		.SetFont(FSlateFontInfo(Font, Style.GetNumberField(TEXT("size")), FName(*Style.GetStringField(TEXT("face")))))
		.SetColorAndOpacity(Lists(Look.Layout, TEXT("backgroundColored"), Name) ? Look.Background : Look.Foreground);
	return SNew(SRichTextBlock)
		.Text(FText::FromString(Shown ? *Shown : FString()))
		.TextStyle(&Letters)
		.WrapTextAt(Wrap)
		.Margin(Sides(Style, TEXT("margin")))
		.LineHeightPercentage(Style.GetNumberField(TEXT("line")))
		.Justification(Way == TEXT("Center") ? ETextJustify::Center : Way == TEXT("Right") ? ETextJustify::Right : ETextJustify::Left);
}

UTexture2D* USignPictures::Formula(int32 Kind, float Shift)
{
	TObjectPtr<UTexture2D>& Made = Formulas.FindOrAdd(Kind);
	if (Made) return Made;
	// shortcut: the shapes of these four are drawn after their names and settings, not after the game's own formula.
	constexpr int32 Side = 256;
	TArray<FColor> Dots;
	for (int32 Y = 0; Y < Side; ++Y)
		for (int32 X = 0; X < Side; ++X)
		{
			const FVector2f At((X + 0.5f) / Side, (Y + 0.5f) / Side);
			const float Wave = 0.5f + Shift - Shift * FMath::Sin(At.X * UE_TWO_PI);
			const float Cover = Kind == 1 ? 1 - 2 * (At - FVector2f(0.5f)).Size() : Kind == 2 ? At.X : Kind == 3 ? At.Y : (At.Y - Wave) * Side;
			Dots.Emplace(255, 255, 255, uint8(FMath::Clamp(Cover, 0.f, 1.f) * 255));
		}
	Made = UTexture2D::CreateTransient(Side, Side, PF_B8G8R8A8, NAME_None, TConstArrayView64<uint8>(reinterpret_cast<const uint8*>(Dots.GetData()), Dots.Num() * sizeof(FColor)));
	Made->UpdateResource();
	return Made;
}
