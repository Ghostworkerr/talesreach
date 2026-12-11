# Making the world feel alive

Owner request: "the world is somewhat empty — study similar games (Stardew Valley, WoW, Red Dead
Redemption 2) to build the world; make the stories interesting; a beginner quest that teaches the
controls; the main quest always on screen like other MMOs, with side quests under it."

We borrow **ideas and techniques** from the genre, never names, characters, places, art or story.

## What the best games in the genre do

### Cozy life sims (Stardew Valley and friends)
- **Every villager has a daily schedule.** They leave home, go to work, visit the square, go to the
  pub in the evening, go to bed. Finding people "where they should be" makes a town feel real.
- **Small talk changes every day,** and villagers gossip about each other and about events.
- **The seasons and the calendar matter** (festivals, birthdays, crops by season).
- **Tiny ambient life everywhere:** birds that scatter when you walk up, critters in the grass,
  falling leaves, fireflies at night.
- **A gentle opening:** the first day is a short guided tour that hands you a goal right away.

### Theme-park MMOs (World of Warcraft and friends)
- **A starting zone with a clear story thread:** the first quest arrives within seconds, and each
  quest hands you to the next person and the next place, so you are never lost.
- **The quest tracker is always on screen:** the main story pinned on top, side quests below, each
  with live counters ("3/5 wolves").
- **Quest hubs:** each town has a handful of people with "!" over their heads.
- **A "breadcrumb" quest** sends you from one town to the next so the world opens up in order.
- **World events and rare monsters** that everyone in the area joins.

### Living open worlds (Red Dead Redemption 2 and friends)
- **Random encounters on the road:** a stranger with a broken cart, an ambush, someone asking for
  help. Small stories that happen *to* you between big ones.
- **People react to you:** greet you, remember what you did, comment on your reputation.
- **Camps and campfires** where people sit, eat, sing and tell stories at night.
- **Body language:** NPCs lean on fences, sweep, carry things, sit on benches, warm their hands.

## What Talesreach already has
Day/night and seasons, weather, NPCs with routines (inn staff, smith, grocer, Watch, miller),
NPC memory of you, reputation and crime, side quests with "!" and "?" markers, a quest board,
world bosses and events, festivals, farming, fishing, gathering, crafting, sitting and sleeping.

## What we are adding (in this order)
1. **Main story with a beginner's Prologue** — done. `shared/src/saga.ts`. Starts the moment you
   arrive; teaches every control one lesson at a time (with PC and phone wording); then Chapter One,
   "The Ember Letter": snuffed grave lanterns, ash footprints, a cult's burning-eye token, the High
   Pass, the Ashen Ruins and a waking wyrm. Always pinned at the top of the tracker; side quests
   listed under it; the gold arrow follows it.
2. **Townsfolk** — done. Six new people walk the Crossroads and Millbrook on daily rounds (a
   farmer, a washerwoman, a village lad, a pilgrim, a fisher, a shepherd). Their gossip changes
   every day and points at the story and the side quests.
3. **Ambient life** — next: birds that take off when you come close, chickens by the farm,
   fireflies and moths at night, smoke from chimneys (2D and 3D).
4. **Road encounters** — later: short events that pop up on the roads (a traveller with a broken
   cart, an ambush, a lost child), each a small reward and a little story.
5. **Chapter Two** — later: what happens now that Ashmaw is waking.
