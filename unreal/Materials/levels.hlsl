// The lights of a priority merger. Each input has a quarter of the picture, and there one light for low, two for medium and
// three for high, from the bottom up. State has the priorities of the center, right and left input, from 0 to 2.
// The color and the gap between two lights are measured from the game's icon.
float Set = UV.y < 0.5 ? State.x : UV.x > 0.5 ? State.y : State.z;
float Up = 3 * saturate((0.958 - 0.5 * step(UV.y, 0.5) - UV.y) / 0.416);
float Gap = step(0.03, frac(Up)) * step(frac(Up), 0.97);
return float3(3, 1.8, 0.2) * step(floor(Up), Set + 0.5) * Gap;
