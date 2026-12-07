# The 3D upgrade (approved by the owner, 2026-12-07)

One shared server, two views of the same live world. 2D keeps working the whole way, so rolling
back is always one switch away.

1. **Prepare, no visible change** — ✅ done
   - `client/src/core/inputStepper.ts`: the fixed-rate movement input, now used by the 2D view and
     ready for the 3D view (same inputs, same timing, same prediction).
   - `client/src/core/worldModel.ts`: the world with no drawing — who is where on my map, smooth
     movement for others, prediction for me, tap-to-walk routes — sending only intentions.
   - Floor-height layer: `assets/maps/<name>/terrain.json` for every map (built by
     `tools/maps/build-terrain.mjs` during `npm run maps`), read by `shared/src/terrain.ts`.
     It comes from the same Collision layer as the server, and a test checks they match tile for tile.
2. **3D prototype of the inn** behind an opt-in "3D beta" switch, sharing the live world.
3. **Convert one region at a time**, with CC0/CC-BY voxel art.
4. **Graphics settings**: view (2D/3D), quality, shadows, effects, frame-rate cap, auto-detect.
5. **3D by default on capable devices** once it does everything 2D does and is fast enough.
