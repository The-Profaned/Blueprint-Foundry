// Blades of grass in the color of the ground under them. UV.y is 0 at the root and 1 at the tip, UV.x is different for each blade.
float Steep, Bare;
float3 Color = Land.Color(Where, 1, 1, Steep, Bare);
// Shorter toward bare earth, and in the distance, until there is only the ground.
float Long = (1 - Bare) * saturate((3800 - distance(Where, Camera)) / 1800);
Opacity = Long * (0.6 + 0.4 * UV.x) > UV.y + 0.02 ? 1 : 0;
Roughness = 0.75;
// Lit like the ground, from either side.
Normal = float3(0, 0, Parameters.TwoSidedSign);
return Color * lerp(0.55, 1.5, UV.y) * (0.85 + 0.3 * UV.x);
