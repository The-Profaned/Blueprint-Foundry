// The numbers of the sparks, from the game's P_PartHitSparks_01, P_BuildingComplete_01 and P_ConveyorMaterialize_01.
// Times: when they start, which of the three they are, and how long they keep coming, or for a part that is done, how many times 300 there are.
struct FSpark
{
	float4 Random;
	float Life, Size, Born;

	float4 Roll(float Number, float3 Seed)
	{
		return frac(sin(float4(Number, Number + 17, Number + 41, Number + 73) * float4(12.9898, 78.233, 37.719, 53.117) + dot(Seed, float3(0.13, 0.37, 0.71))) * 43758.5453);
	}
	bool IsLate(int Number) { return Number >= 1500; }
	bool IsFirst(int Number) { return !IsLate(Number) && Number % 2 == 0; }
	// Number is which one of them it is, and none is left where Life is 0.
	void Make(int Number, float3 Begin, float3 Times)
	{
		Random = Roll(Number, Begin + Times.x);
		float4 More = Roll(Number + 1000, Begin + Times.x);
		Born = Times.x;
		if (Times.y < 0.5) // an item lands
		{
			Life = Number < 70 ? lerp(0.7, 2, More.x) : 0;
			Size = 1;
			if (Number >= 65) Born += (Number - 65) * 0.1;
		}
		else if (Times.y < 1.5) // a part is done
		{
			// The game has two bursts of 150 at once, here in turn, and after them come 95 more.
			Life = IsLate(Number) ? lerp(0.5, 1, More.x) : Number < 300 * Times.z ? lerp(0.5, 2, More.x) : 0;
			Size = IsFirst(Number) ? lerp(4, 6, More.y) : lerp(2, 4, More.y);
			if (IsLate(Number)) Born += lerp(0.2, 1.1, More.z);
		}
		else // a belt or pipe grows, 800 a second
		{
			Life = Number < 800 * Times.z ? lerp(0.5, 1.5, More.x) : 0;
			Size = lerp(3, 5, More.y);
			Born += Times.z * More.z;
		}
	}
};
