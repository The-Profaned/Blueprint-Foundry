// Where a corner of a spark is. All of them are in one mesh, whose corners start in one point. Arm.x tells which spark it belongs to.
FSpark Spark;
int Number = int(Arm.x + 0.5);
Spark.Make(Number, Begin, Times);
float Age = Seconds - Spark.Born;
if (Age < 0 || Age >= Spark.Life) return Begin - Where;
float4 More = Spark.Roll(Arm.x + 2000, Begin + Times.x);
float3 Centered = Spark.Random.xyz * 2 - 1;
float3 From, Speed;
float Fall = 800, Long = Age / Spark.Life;
if (Times.y < 0.5)
{
	From = Begin + Centered * 50;
	Speed = float3((More.xy * 2 - 1) * 400, lerp(100, 600, More.z));
}
else if (Times.y < 1.5)
{
	// Sweep is half the size of what was built.
	From = Begin + Centered * Sweep;
	Speed = float3((More.xy * 2 - 1) * (Spark.IsFirst(Number) ? 400 : 200), Spark.IsFirst(Number) ? lerp(-100, 600, More.z) : lerp(100, 600, More.z));
	Spark.Size *= min(saturate(Long * 5), 1.25 * (1 - Long));
}
else
{
	float3 Along = normalize(Sweep + float3(0, 0, 0.001)), Across = normalize(cross(Along, abs(Along.z) > 0.9 ? float3(1, 0, 0) : float3(0, 0, 1)));
	From = Begin + Sweep * saturate((Spark.Born - Times.x) / max(Times.z, 0.001)) - Along * 50 * Spark.Random.x + Across * 80 * Centered.y + float3(0, 0, 20 * Centered.z);
	Speed = Arm.x % 5 < 1 ? Along * lerp(-100, -200, More.x) + Across * 400 * (More.y * 2 - 1) + float3(0, 0, lerp(-10, 400, More.z))
		: Along * lerp(50, 1200, More.x) + Across * 80 * (More.y * 2 - 1) + float3(0, 0, lerp(-10, 700, More.z));
	Fall = 980;
	Spark.Size *= Long < 0.8 ? lerp(2, 1, Long / 0.8) : 5 * (1 - Long);
}
float3 Now = From + Speed * Age - float3(0, 0, 0.5 * Fall * Age * Age);
Speed.z -= Fall * Age;
float3 Toward = Camera - Now;
float Far = length(Toward), Fast = length(Speed);
float3 Way = Speed / max(Fast, 0.001), Side = normalize(cross(Way, Toward / max(Far, 0.001)) + float3(0, 0, 0.0001));
// As wide as a pixel at least, or it flickers. As long as it moves while a camera takes a picture, by eye.
float Wide = max(Spark.Size, Far * 0.0015);
return Now + Side * Wide * (UV.x - 0.5) + Way * (Wide + Fast * 0.02) * (UV.y - 0.5) - Where;
