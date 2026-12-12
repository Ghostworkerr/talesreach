# Seeded worlds, biomes, dungeons and seven kingdoms (design)

Owner request (2026-12-12): "create world seeds and make unlimited worlds with all kinds of biomes,
dungeons and places to explore … at least 7 kingdoms … each with their own special theme."

## 1. One world, endless land

- The server has one **world seed** (env `WORLD_SEED`, default fixed). Everyone shares the same world
  (it's an MMO), and the same seed always makes the same land on every phone and on the server,
  so nothing extra is downloaded: shared code builds each region on the fly.
- The world is a grid of **regions** (96 × 96 tiles each). A region's id is `r_<x>_<y>` (e.g.
  `r_3_-2`). Walking off a region's edge takes you to the neighbour. The grid has no end.
- The hand-made maps (Crossroads, Millbrook, Greyspire Pass, Saltcove, the Ashen Ruins) stay as they
  are, in the Vale. A **Wayfarer's Gate** at the edge of the Vale leads out into the generated world.
- A region's **biome** comes from smooth temperature / moisture / height noise across the grid,
  so neighbouring regions blend into each other (forests turn into swamps, plains into deserts).

### Biomes
Meadow, Forest, Deep Forest, Swamp, Jungle, Mushroom Grove, Desert, Badlands (red rock), Savanna,
Tundra, Snowfields, Highlands, Volcanic, Coast/Islands, Crystal Barrens. Each has its own ground
tiles, trees and rocks, water or lava, weather, Wildkin and monsters, gathering nodes and colours
on the big map.

### Places to explore in each region (seeded)
- **Dungeons**: cave mouths, crypts and ruined keeps. Each leads to a generated dungeon
  `d_<x>_<y>_<n>_<depth>`: rooms and corridors, monsters matched to the biome, chests, and stairs
  down to a deeper floor (deeper = harder, better loot). Floors go on without end.
- **Points of interest**: abandoned camps, shrines, standing stones, bandit hideouts, ruins,
  traveller's waystones, hermit huts, rare Wildkin dens, treasure caches.
- Danger grows with distance from the Vale, so new players stay near home and veterans can push out.

## 2. Seven kingdoms

The realm rules (docs/GAME_SPEC.md, shared/realm.ts) already give one kingdom offices with real
powers (Monarch, Lords, Commander), policies within bounds, elections, rebellion, trials of arms,
NPC regents for empty seats, treasuries and wars. Each of the seven kingdoms gets the **same rules**
(so nothing that works today breaks), its own offices and treasury, its own territory on the
world grid, and its own theme:

| Kingdom | Theme | Land | Special law (a policy only it has) |
|---|---|---|---|
| **The Vale** | hearth and harvest | green farmland, the Crossroads | farm plot rent (existing) |
| **Thornmarch** | hunters and outlaws | deep thorny forest, wolf country | bounty share for hunters |
| **Sunreach** | caravans and trade | desert, oases, sandstone cities | caravan toll on market sales |
| **Frosthold** | clans and the forge | tundra, snowfields, ice caves | forge tithe (smithing materials) |
| **Saltmere** | sailors and the sea | coast and islands | harbour fee / fish market price |
| **Emberfall** | fire and dragons | volcanic land and ash | dragon-watch reward |
| **Verdance** | druids and wild things | jungle, swamp, mushroom groves | Wildkin sanctuary (befriending bonus) |

- Kingdoms occupy fixed blocks of the region grid around the Vale; their capitals are generated
  towns with an inn, market, smith and a throne hall. Outside the seven, the Wildlands go on
  forever (no kingdom: lawless further out).
- Offices are per kingdom (each kingdom has its own monarch and commander; the Vale also keeps its
  two lords), and one player still holds at most one office anywhere. Messages may name a kingdom,
  but the server decides which one you act for (your office's kingdom, else the land you stand on). Policies are
  looked up by the kingdom of the map you're on. Wars become kingdom against kingdom; Thornmarch
  stays the Vale's old rival.
- The existing saved realm becomes the Vale's, so nothing is lost.

## 3. Building it (phases)

1. **Map source**: one shared place where both server and client get a map, so a generated map can
   stand in for a file. The server loads generated maps when someone travels there.
2. **Region generator** (shared, seeded): biomes, terrain, trees, rocks, water/lava, edge exits,
   points of interest, spawns, gathering nodes; plus a minimap picture and 3D terrain heights.
3. **Dungeon generator**: rooms, corridors, stairs, chests, monsters by depth.
4. **Seven kingdoms** in the realm rules (per-kingdom offices, policies, treasuries, wars), with
   themes, banners and capitals.
5. Waystones, the big map and the Herald learn about the new lands.

Every step keeps the security rules: the server decides spawns, loot and results; generated spawn
and loot tables live on the server; clients only use the shared code to draw the land.
