// The screens and slots of a programmable splitter. Masks: its drawing. Areas: a field of squares, of which the brightest are lit.
// shortcut: the drawing's ring turns in the game, and stands still here.
Glow = 0;
Roughness = 0.5;
if (UV.x > 0.75) return Texture2DSample(Albedo, AlbedoSampler, UV).rgb;
float2 At = float2(UV.x * 2, UV.y);
Roughness = 0.1;
if (At.y < 0.51)
{
	At.y = (At.y - 0.02) * 2.05;
	bool bRing = abs(length(At - float2(0.5, 0.45)) - 0.21) < 0.02;
	Glow = Texture2DSample(Masks, MasksSampler, At).a * (bRing ? 0.03 : 0.1);
}
else
{
	At = (At - float2(0.05, 0.506)) / float2(0.915, 0.476);
	float Square = all(saturate(At) == At) ? Texture2DSample(Areas, AreasSampler, At).r : 0;
	Glow = Square > 0.93 ? float3(1, 0.42, 0.06) : Square > 0.02 ? 0.06 : 0;
}
return 0.003;
