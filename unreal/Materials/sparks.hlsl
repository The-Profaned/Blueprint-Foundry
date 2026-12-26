// The light of a spark. The colors are the game's, of which only how they compare matters: how bright they look is by eye.
FSpark Spark;
int Number = int(Arm.x + 0.5);
Spark.Make(Number, Begin, Times);
float Long = saturate((Seconds - Spark.Born) / max(Spark.Life, 0.001));
float3 Color = Times.y > 1.5 ? float3(8, 1, 0.1) * 5
	: Times.y > 0.5 && Spark.IsFirst(Number) ? lerp(float3(50, 1, 0.5), float3(20, 6, 1), saturate(Long * 5))
	: Times.y > 0.5 && Spark.IsLate(Number) ? float3(50, 5, 0.5)
	: lerp(float3(50, 32.9, 23.8), float3(100, 30, 5), Long);
float2 From = abs(UV - 0.5) * 2;
Opacity = 1;
return Color * Strength * saturate(2 - 2 * dot(From, From));
