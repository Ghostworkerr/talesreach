# Mounts and Wildkin (design)

Two connected systems. Every creature and the riding are original to Talesreach.

## Mounts

- **Getting one.** The stablehand at the Crossroads stable sells a **Pony** (300 coins, ×1.35 speed)
  and a **Riding Horse** (900 coins, ×1.6 speed). Some grown Wildkin can also be ridden (see below).
  Mounts are owned (one row each, unique id), are never tradeable, and can't be sold for coins
  (no coin faucet).
- **Mount up / get down.** Press the saddle button (or `R`). Mounting takes about 1.2 s and plays a
  hop-on animation; moving, being hit or attacking cancels it. Not allowed indoors, in combat (hit
  in the last 5 s), while sitting, sleeping, downed or jailed.
- **Riding.** The server multiplies walk speed by the mount's speed. Client prediction uses the
  same shared function, so there is no rubber-banding. You get down automatically when you attack,
  use a skill, take damage, enter an interior, sit or sleep. Gathering, crafting and talking stay
  allowed from the saddle except where a station needs you on foot.
- **Riding skill.** A new skill (1–100) that grows with distance ridden: +0.2% speed per level
  (max +20%) and faster mounting.
- **Seen by everyone.** `mount` (kind id or "") is synced on each player in WorldState. Other
  players see the animal under the rider in 2D (paper-doll horse with leg cycle, mane and tail
  sway) and in 3D (voxel horse), so the rider bobs with the gait.

## Wildkin (creature collecting)

- **What they are.** Peaceful wild creatures that roam the wilds by region, separate from hostile
  monsters. There are 24 species, each with a rarity (common / uncommon / rare / mythic), a home
  region, a favourite food, and a **trait** that helps you.
- **Befriending.** Walk up slowly and offer a food from your bag (tap the creature → "Offer …").
  The server checks distance, that the creature exists and isn't already taken, and that you have
  the food. It uses up the food (logged) and rolls a chance from rarity, the favourite-food bonus,
  your **Taming** skill and how calm the creature is (running at it lowers calm). On success the
  creature joins you; on failure it may flee. Each try trains Taming.
- **Wildkin Journal.** A collection book listing every species: unseen (silhouette), seen, or
  befriended (with count, best level and a short description). Filling pages gives titles
  ("Kin-friend", "Beastwarden") and small rewards.
- **Companion.** Pick one befriended kin to follow you (synced in WorldState so others see it).
  Its trait is always on, for example:
  - Ember Fox: light at night, and small fire bites in fights.
  - Burrow Hare: finds extra herbs when gathering.
  - Glimmer Moth: +sight in fog.
  - Bramble Boar: tanks a hit every 30 s.
- **Growing.** Companions gain XP while you travel, fight and gather with them (levels 1–20).
  Some species grow big enough to **ride** at level 10 (Mossback Stag, Dune Strider, Thunder Ram,
  Frostmane Lynx), and then they appear in your mount list.
- **Limits.** Up to 30 kin in the Kinstead (storage at the stable), one companion out. Kin can be
  released back to the wild. Kin are never tradeable or sellable, which keeps them out of the
  economy and out of real-money trading.

## Safety and fairness

- Every message (`mountUp`, `mountDown`, `befriend`, `setCompanion`, `releaseKin`, `buyMount`) has a
  Zod schema, a rate limit and an abuse-case test.
- Server decides speed, success rolls, spawns and locations; spawn tables live only on the server.
- Food use and mount purchases are written to the economy log inside one transaction.
- Fine for all ages: no fighting between players' creatures, and nothing scary beyond the
  monsters already in the game.
