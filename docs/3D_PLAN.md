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
3. **Convert one region at a time**, with CC0/CC-BY voxel art. — ✅ done (every map)
   - `client/src/three/voxels.ts` turns each streamed chunk into voxels **from the same CC0 Kenney
     tiles as 2D** (no second art family, so 2D and 3D always match): flat ground; walls and houses
     as blocks whose front shows the 2D tiles stood up (door at the bottom, roof above) with the
     roof tiles on top; trees, fences, rocks and bushes as upright cut-outs with tree tops stacked on
     trunks; furniture as low blocks; rugs/flowers/paths flat; water and lava sunk with banks.
   - Converted and checked: the inn and every interior, the Crossroads, Millbrook, the Ward,
     Greyspire Pass, Saltcove and the Ashen Ruins (a test builds every chunk of every map).
   - Day and night (sky from blue to dusk orange to night blue), cloud gloom, fog, rain, snow and
     storm flashes; torches, candles and hearths light up nearby at night; your lantern at night.
   - Combat shows in 3D: red ground warnings that fill up before a monster's big attack (circle,
     cone, charge line, thrown bolt; green ring for a heal), health bars, flying shots, damage
     numbers and words ("Dodged!", "Parry!"), emote icons.
   - Animations: walking, sword swings, guarding, dodge rolls, lying downed, sitting, reviving,
     dizzy when stunned; monsters lunge when they attack and topple when beaten.
   - Walls and trees right in front of you cut away so they never hide you.
4. **Graphics settings**: view (2D/3D), quality, shadows, effects, frame-rate cap, auto-detect. — ✅ done
   - ⚙ Settings: View 2D/3D, Quality Low/Medium/High, Shadows (3D), Reduced effects (no screen
     shake, no lightning or impact flashes, half the rain/snow), Frame rate Max/60/30, and
     ✨ Auto-detect (checks WebGL 2 and the graphics chip: software or old chips get 2D/Low/30 fps,
     mid phones 3D/Medium without shadows, strong devices 3D/High with shadows).
   - Everything applies at once, no reload (the frame-rate cap too, in both views).
5. **3D by default on capable devices** once it does everything 2D does and is fast enough. — ✅ done
   - At start-up the game checks the device (WebGL 2, graphics chip, memory): capable devices
     start in 3D, weak ones in 2D (the low-end mode). A first visit also gets matching quality,
     shadows and frame rate. If a player picks 2D or 3D themselves, that choice always wins.
   - Safety nets: if 3D can't start (no WebGL, out of memory) or runs under ~22 frames a second,
     the game drops back to 2D by itself and says so; the world, friends and save are the same.
   - Rolling back for everyone: change `startupGraphics` in `client/src/prefs.ts` to never pick 3D.
