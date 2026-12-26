// The light between the two halves of the conveyor monitor: thirteen thin rays, and a glow where they come out.
// shortcut: how many there are and how they fade is measured from the game's icon.
float Beside = abs(frac(UV.x * 13) - 0.5);
float Out = 2 * abs(UV.y - 0.5);
float Ray = smoothstep(0.06, 0.02, Beside) * lerp(0.35, 1, Out);
Opacity = 1;
return float3(1, 0.05, 0.02) * (4 * Ray + 3 * pow(Out, 10));
