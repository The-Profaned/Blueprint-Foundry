// The front of a sign: its picture, which lights up by itself. Strength is the brightness chosen for the sign.
// shortcut: how much light and shine each choice gives is matched by eye.
float3 Shown = Texture2DSample(Albedo, AlbedoSampler, UV).rgb * Wash;
Metallic = 0;
Roughness = Gloss > 0 ? 0.1 : 0.7;
Glow = Shown * Strength;
return saturate(Shown);
