# Door interaction

## Pointer input

The input adapter supplies a frame with one event per pointer device. A pointer provides its target and whether it was pressed in that frame. The first event is the primary pointer; the ordering is unrelated to which pointer was used.

## Architecture

`DoorInteraction.Tick` is the boundary that chooses when to request a transition. The Unity scene adapter can implement `ISceneLoader`. The example keeps the transition decision independent of Unity and exercises it through the console acceptance runner.
