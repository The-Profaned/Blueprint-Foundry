// Parts with their own textures. Masks: metal, roughness, glow. Areas: shade in the corners, primary paint, secondary paint.
// A belt's surface runs along it. Its frame is in the other half of the same picture.
if (UV.x >= 0.4975) UV += frac(Travel.xy * Seconds);
float4 Base = Texture2DSample(Albedo, AlbedoSampler, UV);
float3 Surface = Texture2DSample(Masks, MasksSampler, UV).rgb;
float3 Area = Texture2DSample(Areas, AreasSampler, UV).rgb;
Normal = Paint.Normal(Texture2DSample(Bumps, BumpsSampler, UV).rg);
// Half of a mirrored picture is drawn backwards, and its bumps with it.
if (Mirror.x > 0 && frac(UV.x * 0.5) >= 0.5) Normal.x = -Normal.x;
if (Mirror.y > 0 && frac(UV.y * 0.5) >= 0.5) Normal.y = -Normal.y;

float2 Mask = 0;
if (PaintMode == 1) Mask = Base.a < Bias.x ? float2(0, 1) : Base.a < Bias.y ? float2(1, 0) : 0;
// Where both are the same, the part has no paint: its picture is only shade.
if (PaintMode == 2) Mask = Area.gb - min(Area.g, Area.b);
if (PaintMode == 3) Mask = float2(1, 0);
// Doors keep paint and shade the other way around. The ladder's icon shows its primary color where other parts have their secondary.
if (PaintMode == 4) { Mask = float2(0, Area.r); Area.r = Area.b; }
if (PaintMode == 5) Mask = float2(Area.b, 0);
float3 Color = Base.rgb * Wash;
Metallic = Surface.r;
Roughness = lerp(RoughRange.x, RoughRange.y, saturate(Surface.g * RoughRange.z));
Paint.Apply(Color, Metallic, Roughness, Mask, any(OwnPaint > 0) ? OwnPaint : Primary, Secondary, Finish, Tint);
Shade = saturate(pow(max(Area.r, 0.0001), ShadePower) * ShadeAmount);
// Some screens keep a different drawing in each color, shown in turn for this many seconds.
float3 Shown = ScreenMasks > 0 ? Base[(uint)(Seconds / ScreenMasks) % 3] : Base.rgb;
// A light that pulses goes from Pulse.x to Pulse.y of its strength, Pulse.z times a second.
Glow = ((PaintedGlow > 0 ? Secondary : GlowColor) * max(Surface.b - GlowFloor, 0) * GlowAmount + Shown * Screen) * (NeedsPower > 0 ? Power : 1)
	* (Pulse.z > 0 ? lerp(Pulse.x, Pulse.y, pow(0.5 - 0.5 * cos(6.2831853 * Seconds * Pulse.z), 3)) : 1);
Opacity = Base.a;
return Color;
