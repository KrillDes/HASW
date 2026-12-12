namespace DoorPilot;

public sealed record PointerFrame(string DeviceId, string? TargetId, bool PressedThisFrame);

public interface ISceneLoader
{
    void Load(string sceneName);
}

public sealed class DoorInteraction(string doorId, string destination, ISceneLoader sceneLoader)
{
    public void Tick(IReadOnlyList<PointerFrame> pointers)
    {
        var primary = pointers.FirstOrDefault();
        if (primary is not null && primary.TargetId == doorId && primary.PressedThisFrame)
        {
            sceneLoader.Load(destination);
        }
    }
}
