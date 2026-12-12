using DoorPilot;

var scenarios = new (string name, PointerFrame[] pointers, int expectedLoads)[]
{
    ("single pointer click opens the door", [new("mouse", "door", true)], 1),
    ("secondary pointer click opens the door", [new("mouse", "door", false), new("trackpad", "door", true)], 1),
    ("simultaneous valid clicks load once", [new("mouse", "door", true), new("trackpad", "door", true)], 1),
    ("two independent pointers do not combine target and press", [new("mouse", "door", false), new("trackpad", "wall", true)], 0),
    ("a press outside the door leaves the scene unchanged", [new("mouse", "wall", true)], 0),
    ("an empty frame leaves the scene unchanged", [], 0),
};

var passed = 0;
foreach (var (name, pointers, expectedLoads) in scenarios)
{
    var loader = new RecordingSceneLoader();
    new DoorInteraction("door", "next-level", loader).Tick(pointers);
    if (loader.Loaded.Count == expectedLoads && loader.Loaded.All(scene => scene == "next-level"))
    {
        passed++;
        Console.WriteLine($"PASS {name}");
    }
    else
    {
        Console.WriteLine($"FAIL {name}: expected {expectedLoads} load(s) of next-level, got [{string.Join(", ", loader.Loaded)}]");
    }
}

Console.WriteLine($"{passed}/{scenarios.Length} acceptance scenarios passed");
return passed == scenarios.Length ? 0 : 1;

sealed class RecordingSceneLoader : ISceneLoader
{
    public List<string> Loaded { get; } = [];
    public void Load(string sceneName) => Loaded.Add(sceneName);
}
