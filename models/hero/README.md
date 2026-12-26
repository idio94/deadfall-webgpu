# DEADFALL — Drop-In AAA Hero Asset Slots

Drop any high-poly `.glb` file (from Sketchfab, Mixamo, Quixel Megascans, or Blender) into this folder (`public/models/hero/`) and enter its filename in [`manifest.json`](./manifest.json). DEADFALL automatically loads your custom `.glb` on refresh with zero code edits.

## Supported Slots

| Manifest Key | Example File | Notes |
| --- | --- | --- |
| `"zombie"` | `"zombie.glb"` | Rigged humanoid `.glb` with `Idle` / `Walk` / `Run` animation clips (Mixamo or Sketchfab skeletal rig). Automatically replaces the infected troopers while keeping anatomical headshot/torso/limb hitboxes. |
| `"pistol"` | `"weapon_pistol.glb"` | First-person sidearm mesh (replaces M9 Tactical). Automatically aligned along `-Z` barrel axis. |
| `"rifle"` | `"weapon_rifle.glb"` | First-person rifle mesh (replaces the scanned 7.62 marksman rifle / M24 slot). |
| `"shotgun"` | `"weapon_shotgun.glb"` | First-person combat shotgun mesh (overrides M870 viewmodel when set). |
| `"vehicle"` | `"vehicle_wreck.glb"` | Hero wrecked vehicle `.glb` (replaces the procedural burnt wreck sedan). |

## Example `manifest.json`

```json
{
  "zombie": "horror_zombie_mixamo.glb",
  "pistol": null,
  "rifle": "m4a1_tactical_fps.glb",
  "shotgun": null,
  "vehicle": "wrecked_suv.glb"
}
```
