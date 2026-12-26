// The space that a part takes up: the four sides of a box, white, and red where something is in the way.
// The numbers are the game's own (glow 3, lines 0.1). How it puts them together isn't in its files.
// Place is in the engine's cube, which is 1 m wide around its middle.
Opacity = 1;
float3 Near = abs(Place) / 50;
float Side = max(Near.x, Near.y);
// The game's box has no top and bottom.
if (Near.z > Side) return 0;
float2 On = float2(min(Near.x, Near.y), Near.z);
// Lines of about a pixel on each side of an edge, from any distance.
float2 Line = saturate(1.5 - (1 - On) / max(fwidth(On), 1e-5));
float Low = 0.5 - Place.z / 100;
float3 Color = lerp(float3(1, 1, 1), float3(1, 0, 0), Encroaches);
return Color * (3 * max(Line.x, Line.y) + 0.1 * Low);
