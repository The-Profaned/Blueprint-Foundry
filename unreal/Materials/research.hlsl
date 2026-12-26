// The MAM's screens. The picture keeps a drawing in each color, and the shader puts them where they belong. Where, and in which color, is from photos of the game.
// shortcut: everything stands still, and the screen for hard drives is black, as it is without a drive.
const float3 Orange = float3(1, 0.42, 0.06), White = 1;
float3 Ink = Texture2DSample(Albedo, AlbedoSampler, UV).rgb;
if (UV.y < 0.49 && UV.x < 0.2)  // lights
	return Ink.r > 0.5 ? 0.003 : Ink.g > 0.3 ? White : Ink.b > 0.12 ? Orange : 0.05;
if (UV.y < 0.32) return 0.003;
if (UV.x < 0.42)
{
	if (UV.y > 0.67) return max(Ink, 0.003);  // the logo
	float Wave = 0.55 + 0.012 * sin(UV.x * 42) * sin(UV.x * 17);
	return UV.y > 0.45 && abs(UV.y - Wave) < 0.0025 ? White : max(Ink.r * Orange, 0.003);
}
if (UV.y > 0.67)  // a scan, and a strand of DNA beside it
{
	float Far = length(UV - float2(0.664, 0.836));
	float Strand = UV.x > 0.82 && UV.x < 0.96 && abs(UV.y - 0.838) < 0.132 ? Texture2DSample(Albedo, AlbedoSampler, UV - float2(0.276, 0)).b : 0;
	return max((Far < 0.015 ? White : Far > 0.066 && Far < 0.1 ? 0.25 : Orange) * Ink.r + Orange * Strand, 0.003);
}
// Code, and two frames with more of it.
if (UV.x < 0.755) return max(Texture2DSample(Albedo, AlbedoSampler, UV + float2(0.25, 0)).b * Orange, 0.003);
bool bFrame = UV.x > 0.765 && UV.x < 0.977 && UV.y > 0.35 && UV.y < 0.655 && Ink.r < 0.1;
float Small = bFrame ? Texture2DSample(Albedo, AlbedoSampler, float2(0.7 + (UV.x - 0.765) * 1.4, UV.y * 1.7)).b : 0;
return max(Ink.r + Small * (UV.y < 0.545 ? 0.8 : 0.25), 0.003);
