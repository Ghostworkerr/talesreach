# Talesreach — 3D art direction

The owner wants the 3D world to look **as good as possible** — not "a 2D map extruded". This is
the brief the art director scores every visual upgrade against. Scores and notes go in
`docs/ART_REVIEWS.md` (newest first).

## The look we're going for
A warm, hand-crafted **storybook medieval village** in a chunky stylised 3D: soft-edged low-poly
and voxel shapes, rich but not neon colours, warm sunlight and cool shadows, cosy lantern light at
night. Think a toy-diorama village seen from above at a friendly angle. Readable on a phone screen
in landscape at a glance.

- **Faithful to the 2D game**: same places, same layout, same colours for each person's clothes
  and hair, same monsters. 3D is a richer view of the same world, never a different game.
- **Everything is what it is**: a house reads as a house (walls, door, windows, roof, chimney),
  a tree as a tree, a scarecrow as a scarecrow, a wolf as a wolf. No stand-in blocks.
- **Everyone is someone**: a player's chosen hair style, beard, hat, outfit and skin show in 3D;
  villagers each have a recognisable look that fits their job; every monster kind has its own
  silhouette.
- **Consistency**: one art family. No mixing flat pixel-art pictures with smooth 3D models.
- **Clarity over spectacle**: you, your target and danger are always easy to see. Things never
  turn see-through unless they're actually hiding you.
- **Phone-first**: shapes read at small size; detail comes from silhouette and colour, not tiny
  textures; it must hold 30+ fps on a mid-range phone at Medium.

## Scoring (each 0–10; overall = the average, one decimal)
1. **Readability** — can you tell instantly what every object, person and creature is?
2. **Character variety** — do players, villagers and monsters look clearly different from each other?
3. **Architecture** — do buildings look like real, appealing buildings (proportion, roof, door, windows, detail)?
4. **Nature & props** — trees, rocks, bushes, crops, graves, tents, furniture: appealing and believable?
5. **Lighting & mood** — warm, soft, good shadows, day/night/weather atmosphere?
6. **Consistency** — one coherent style, no clashing pixel-art/3D mixes, no visual bugs (holes, flicker, z-fighting, see-through glitches)?
7. **Faithfulness** — does it match the 2D world's layout, colours and identity?
8. **Polish** — would a player screenshot this and share it?

A score under 6 in any line is a must-fix before calling the upgrade done.

## Scenes (tools/art/scenes.json)
Photographed with `npm run shots -- <folder>` from the development gallery (`/gallery/?scene=…`):
inn interior, the inn and square, walking beside a house, training yard, farms, forest edge,
Millbrook square, Saltcove beach, Greyspire in snow, Ashen Ruins at night, character line-up.
