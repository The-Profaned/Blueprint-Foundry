// Where a moving surface is by now, seen from where it was made. Red marks what turns, and how far cloth gives.
// shortcut: the light on it stays that of where it was made, which a slow part doesn't show.
float3 Way = 0;
if (dot(Spin, Spin) > 0) Way = RotateAboutAxis(float4(normalize(Spin), 6.2831853 * frac(length(Spin) * Seconds)), float3(0, 0, 0), Place) * step(0.5, Red);
// The game's own wind isn't known, only how far it goes. This is a slow gust with a ripple in it,
// always away from the fence that the cloth hangs on.
Way.x += Flutter * Red * (0.5 + 0.3 * sin(Seconds * 1.1 + Place.y * 0.012) + 0.2 * sin(Seconds * 2.7 + Place.y * 0.03 + Place.z * 0.02));
return Way;
