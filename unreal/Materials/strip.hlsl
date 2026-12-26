// The sheet of light on the last belt: three waves across, white at the rails, in the color the belt is painted with.
// shortcut: the waves are measured from the game's icon, and whether they move isn't known.
float Wave = 0.5 + 0.5 * cos(6 * PI * (UV.x - 0.5));
float Edge = pow(abs(2 * UV.x - 1), 8);
float3 Hue = Secondary / max(max(Secondary.r, max(Secondary.g, Secondary.b)), 0.01);
Opacity = saturate(lerp(OpacityRange.x, OpacityRange.y, Wave) + Edge);
return (Hue * 0.55 + 0.15 + 0.25 * Wave + 2 * Edge) / Opacity;
