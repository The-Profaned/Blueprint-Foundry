// The dial of a valve. Masks: around the scale, the needle, a mark, shade. The scale goes three quarters around from the lower left.
// Nothing flows here, so the needle is at the start.
float4 Mark = Texture2DSample(Masks, MasksSampler, UV);
float4 Logo = Texture2DSample(Albedo, AlbedoSampler, UV);
float2 P = UV - 0.5;
float Along = frac(atan2(P.x, -P.y) / 6.2831853 + 0.375) / 0.75;
// State.x is how much of the flow the valve holds back.
float3 Color = lerp(Along > 1 - State.x ? LimitColor : 0.5, 0.85 * Mark.a, Mark.r);
Color = lerp(Color, LimitColor, Mark.b);
Color = lerp(Color, Logo.rgb, Logo.a);
const float Turn = 6.2831853 * 0.375;
float2 Q = float2(P.x * cos(Turn) - P.y * sin(Turn), P.x * sin(Turn) + P.y * cos(Turn)) + 0.5;
Color = lerp(Color, NeedleColor, step(0.1, Texture2DSampleLevel(Masks, MasksSampler, Q, 0).g));
Metallic = step(Rim, length(P));
Roughness = 0.3;
return Color;
