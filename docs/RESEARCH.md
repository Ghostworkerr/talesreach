# Lessons from other MMOs, and how Talesreach uses them

Written 2026-12-06 at the owner's request ("study old-school WoW, Toram Online, Albion Online,
EVE Online… and player + guild housing"). This is about **mechanics and ideas**, never copying
names, art, maps or story. Each idea says what we take, why, and which task builds it.

## What each game does well

### Old-school World of Warcraft
- **Rested bonus:** log out in an inn and you earn bonus progress for a while when you return.
  Rewards coming back without punishing short sessions. → We give *Rested* skill-gain bonus for
  logging out in an inn bed or your own home (task 3.6c).
- **Hearthstone:** one item that takes you home on a long cooldown. → A "Homeward charm"
  (bind at an inn or your house; long cooldown; can't use while Wanted) (task 3.6c).
- **The journey matters:** separate zones with their own look, monsters, quests and towns;
  roads between them; travel is part of the adventure (flight paths later). → More regions,
  each a separate map connected by roads and gates (task 3.6a, then 5.1).
- **Elite group monsters, dungeons and rare spawns** worth bringing friends for. → Rare named
  monsters per region and a small group dungeon in the new region (task 3.6a / 5.1).
- **Reputation with rewards at each step** (special recipes, tabards). → Already have
  standings; add rewards per standing (recipe/cosmetic per faction) (polish pass).
- **Mounts as a big milestone.** → A horse from the stables (Phase 4/5; speed only off-road).

### Toram Online (mobile-first)
- **Controls made for phones:** big buttons, auto-walk to a quest target, one-hand play.
  → "Show me the way" on tracked quests: tap to auto-walk (polish pass).
- **Mix any skills freely** — no fixed class. → Already our design (25 skills, no classes).
- **Appearance gear** worn over real gear. → Cosmetic slots (task 3.9 shop; also craftable dyes).
- **Refining with risk** (upgrade gear, may fail). → Gentle version: Masterwork reforging with a
  fee and no item loss (later).
- **Boss difficulty tiers.** → Normal/Hard world-boss versions (5.1).

### Albion Online
- **Everything is player-made** and the economy is local: each town has its own market, so
  hauling goods between towns earns money (and risk on dangerous roads). → Each new town gets its
  own Trading Post; prices differ (task 3.6a adds a second town's market).
- **Zones coloured by danger** (safe → full-loot). → Ours: safe / dangerous / lawless already.
- **Personal islands and guild islands:** a plot you own with a house, farm beds, animal pens,
  crafting stations; guild islands are bigger and shared. Laborers in your house turn journals
  into resources. → Our *housing ward* with plots, farm beds and stations (3.6b), and *guild
  halls* (3.6d). Later: hire an NPC helper who works in your house while you're away (Phase 4).
- **Repair costs, item wear, market tax.** → Already have wear/repair and 8% post fee.

### EVE Online
- **One world, real consequences:** losses matter, so wins matter; killmails become news.
  → The Herald reports big bounties, first clears, guild foundings (task 3.8).
- **Corporations with roles, tax and shared hangars.** → Guilds (done) get a treasury with
  deposits/withdrawals by rank and a small tax option on members' bounty income (3.6d).
- **Player structures** that cost upkeep and can be lost. → Houses and halls cost weekly
  upkeep; unpaid ones go *dormant* (locked, nothing lost) instead of being destroyed.
- **Contracts** (courier, item exchange). → Courier jobs between towns on the orders board
  (after 3.6a).
- **Security levels** (high/low/null). → Our safe/dangerous/lawless.

## Player housing — how the best do it, and our plan

| Game | How | Good | Bad |
|---|---|---|---|
| FFXIV | Plots in shared wards; lottery; houses demolished after long inactivity | Neighbourhoods feel alive | Scarcity, lotteries, losing homes |
| ESO | Fully instanced homes, free placement of furniture, visit anyone's | Everyone gets one; great decorating | Feels lonely |
| Albion | Personal island instance, upgradeable; guild islands | Useful (farms, stations) | Cut off from the world |
| WoW garrisons | Personal instance with followers | Useful | Players stopped visiting towns |
| ArcheAge | Open-world land claims, tax | Real ownership | Land grabs, griefing |

**Talesreach plan (best of each, none of the pain):**
1. **Stage 1 — your inn room** (rented room you already have) gets 6 decoration spots.
2. **Stage 2 — the Hearthside Ward:** a new map reached from the Crossroads by a lane. It has
   numbered plots with a house on each. **Every house interior is its own instance**, so there is
   never a shortage: buying "House 7" gives you *your* copy of house 7's interior; the outside
   street is shared and shows the owner's name sign and door colour. (ESO's "everyone gets one"
   + FFXIV's living street, without lotteries.)
3. **Furniture is real crafted items** (carpentry/tailoring/smithing) placed on a grid; placing
   takes it out of your bags, picking up gives the *same* item back (unique ids, logged).
4. **Useful homes:** storage chest (bigger than the inn's), a bed (wake here, Rested bonus),
   up to 2 crafting stations, 4 farm beds in the garden, a trophy wall (monster trophies).
5. **Permissions:** Private / Friends / Guild / Everyone can visit; only you (and a spouse
   later) can move furniture or open chests.
6. **Upkeep** paid weekly from a house strongbox (economy sink). If it runs dry the house goes
   *dormant*: locked, nothing lost; pay to wake it. After 60 days dormant, furniture is mailed to
   you as a parcel and the plot is freed — nothing is ever deleted.
7. **Visiting:** knock on a door in the ward; the owner's permission decides if you can enter.

## Guild halls
- Bought by a guild Leader from the **guild treasury** (members deposit coins; every coin is
  logged; withdrawing is Leader-only, Officers can deposit and pay upkeep).
- A hall is a larger instanced interior on a big plot in the ward, with a banner of the guild's
  tag over the door outside.
- Inside: guild chest (rank-based access: Members take only from the first tab), shared
  crafting stations, meeting hall, trophy wall, a "summoning banner" to travel to the hall.
- Upgrades (bigger chest, more stations, a garden) cost coins and materials — a long goal for
  a guild to work on together.
- Upkeep weekly from the treasury; dormant rules as for houses.

## Building
For a 2D top-down world on phones, free-form building of whole houses is fiddly and invites
griefing. So:
- **Build mode inside things you own** (your house, its garden, your guild hall if your rank
  allows): a grid appears; pick a piece from your bags; tap a tile; rotate; confirm.
- Pieces: furniture, rugs, lamps, shelves, crafting stations, fences, garden beds, paths,
  hedges, decorative walls. Made by players from planks, stone, cloth, iron.
- The server checks every placement: you own/may build here, the tile is inside the plot and
  free, the item is yours and not equipped; caps per house so it stays fast.
- Later (Phase 4): guilds build **outposts** in lawless land from big projects everyone
  contributes materials to.

## More regions and buildings you can enter
- The Crossroads gets more doors: **Smithy** (anvil, forge), **General Store** (the trader inside),
  **Chapel** (pardons, weddings later), **Watch House** (the jail inside), **Stables**.
  Each interior is a small map behind a short fade, like the inn.
- **New region: Millbrook** — a farming village east along the road (its own inn, market,
  mill, quests and a river), with the **Hearthside Ward** housing lane between the two towns.
- **Old Greenwood** — forest region with stronger monsters, a rare named boss and a small cave
  dungeon (task 5.1 adds mountains/coast/ruins after that).

## Where each idea lands in TASKS.md
- 3.6a World expansion: enterable buildings in the Crossroads + Millbrook + the road between.
- 3.6b Player housing in the Hearthside Ward (plots, instanced interiors, permissions, upkeep).
- 3.6c Build mode + furniture crafting + Rested bonus + Homeward charm.
- 3.6d Guild treasury + guild halls.
