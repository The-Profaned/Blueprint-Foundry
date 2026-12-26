// The AWESOME Shop. The right half of the pictures is the sign on top. The left half is for the shop's four walls, a poster that
// the shader puts together from Areas: a coupon, a gray bar behind it, two texts and a shine. Where they go is from the game's icon.
// shortcut: the shine stands still.
if (UV.x >= 0.5)
{
	float3 Surface = Texture2DSample(Masks, MasksSampler, UV).rgb, Color = Texture2DSample(Albedo, AlbedoSampler, UV).rgb;
	Normal = Paint.Normal(Texture2DSample(Bumps, BumpsSampler, UV).rg);
	Metallic = Surface.r;
	Roughness = Surface.g;
	Glow = Color * Surface.b * 0.4;
	return Color;
}
Normal = float3(0, 0, 1);
Metallic = 0;
Roughness = 0.4;
#define PIECE(At) Texture2DSampleGrad(Areas, AreasSampler, At, DDX(UV), DDY(UV))
#define WITHIN(At, From, To) (all((At) > (From)) && all((At) < (To)))
float3 Color = UV.y > 0.7 + 0.04 * UV.x + 0.48 * UV.x * UV.x ? float3(0.604, 0.597, 0.597) : 1;
float2 At = UV - float2(0, 0.35);  // the coupon
float2 Below = float2(UV.x, 1.322 - UV.y);  // and its reflection
if (WITHIN(Below, float2(0, 0.35), float2(0.26, 0.485))) Color *= lerp(1, 0.86, PIECE(Below).a * saturate((Below.y - 0.35) * 8));
float2 Low = UV + float2(0, 0.136);
if (WITHIN(Low, float2(0, 0.95), float2(0.26, 0.99))) Color *= 1 - 0.6 * PIECE(Low).a;
if (WITHIN(Low, float2(0, 0.68), float2(0.41, 0.735))) Color = lerp(Color, PIECE(Low).rgb, PIECE(Low).a);
// The two texts take turns of ten seconds.
float2 Text = UV + float2(0, frac(Seconds / 20) < 0.5 ? 0.232 : 0.136);
if (UV.x > 0.262 && (frac(Seconds / 20) < 0.5 ? Text.y > 0.83 && Text.y < 0.95 : Text.y > 0.737 && Text.y < 0.82)) Color = lerp(Color, PIECE(Text).rgb, PIECE(Text).a);
if (WITHIN(At, 0, float2(0.255, 0.49)))
{
	float4 Coupon = PIECE(At);
	Color = lerp(Color, Coupon.rgb + PIECE(At + float2(0.25, 0)).a * 0.12, Coupon.a);
}
Glow = Color * 0.4;
return Color * 0.1;
