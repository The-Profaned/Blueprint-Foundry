// The Crafting Bench's two windows: glass with a small room behind it, painted on the six sides of a cube. Albedo: the furnace. Masks: the printer.
// The file has no plane to put the rooms on, so their places are the windows' own, in cm.
// shortcut: how strongly it glows is by eye, from a photo.
bool bFurnace = Place.z < 120;
float3 Half = bFurnace ? float3(18.4, 18.4, 21.5) : float3(34, 34, 24);  // depth, width, height
float3 At = bFurnace ? float3(-1, (-95.5 - Place.x) / Half.y, (Place.z - 84.5) / Half.z) : float3(-1, -Place.y / Half.y, (Place.z - 160) / Half.z);
float3 Way = -(bFurnace ? float3(Look.y, -Look.x, Look.z) : float3(-Look.x, -Look.y, Look.z)) / Half;
Way = abs(Way) < 1e-5 ? 1e-5 : Way;
float3 Far = ((Way > 0 ? 1 : -1) - At) / Way;
float3 Hit = At + Way * min(Far.x, min(Far.y, Far.z)), Size = abs(Hit);
float Side;
float2 On;
if (Size.x >= Size.y && Size.x >= Size.z) { Side = Hit.x > 0 ? 0 : 1; On = float2(Hit.x > 0 ? -Hit.z : Hit.z, -Hit.y) / Size.x; }
else if (Size.y >= Size.z) { Side = Hit.y > 0 ? 2 : 3; On = float2(Hit.x, Hit.y > 0 ? Hit.z : -Hit.z) / Size.y; }
else { Side = Hit.z > 0 ? 4 : 5; On = float2(Hit.z > 0 ? Hit.x : -Hit.x, -Hit.y) / Size.z; }
On = clamp(On * 0.5 + 0.5, 0.02, 0.98);
float3 Room = bFurnace ? Texture2DArraySampleLevel(Albedo, AlbedoSampler, float3(On, Side), 0).rgb : Texture2DArraySampleLevel(Masks, MasksSampler, float3(On, Side), 0).rgb;
// Squared, as the small pictures have a lot of noise in the dark.
Glow = Room * Room * (bFurnace ? 14 : 2) + GlowColor * (bFurnace ? 0.1 : 0.02);
Roughness = 0.1;
return 0;
