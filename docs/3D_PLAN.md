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
2. **3D prototype of the inn** behind an opt-in "3D beta" switch, sharing the live world. — ✅ done
   - ⚙ Settings → View: 2D / 3D (beta). Saved per device; 2D is the default.
   - `client/src/three/view3d.ts` (Three.js, MIT, loaded only when 3D is chosen): blocks built from
     terrain.json — floors, walls three blocks high that cut away when they'd hide you, furniture,
     water and lava; blocky people coloured from their 2D sprites, walking animation, name labels;
     warm lantern light, fog and soft shadows (no shadows on Low quality).
   - Same server, same messages: the 2D scene still runs underneath (input, UI, prediction), the
     3D view only draws. Tap-to-walk works through a raycast onto the floor.
   - Maps not converted yet simply show in 2D.
3. **Convert one region at a time**, with CC0/CC-BY voxel art.
4. **Graphics settings**: view (2D/3D), quality, shadows, effects, frame-rate cap, auto-detect.
5. **3D by default on capable devices** once it does everything 2D does and is fast enough.
