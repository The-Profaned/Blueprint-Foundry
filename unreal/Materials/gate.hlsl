// The slats of a garage door gather under Top as they go up. Without a Top it is a gate: four panels that slide behind the last one,
// and the green of their colors counts them. Length is how far the first one goes.
float Open = saturate(State.x / 100);
if (Top > 0) return float3(0, 0, min(Open * Top, max(0, Top - Place.z)));
return float3(0, Open * Length * (1 - round(Marks.g * 5.12) / 3), 0);
