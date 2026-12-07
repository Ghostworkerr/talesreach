# Talesreach — Task list for Claude Code

How to use: the owner opens Claude Code on this repo and says **"Do the next task."**
Claude Code does the first unticked task, ticks it, commits, and reports back in plain
language with how to test it on a phone. Follow CLAUDE.md for every task.

Things only the owner can do are marked **[OWNER]**. Ask for them only when that task is
reached, with simple step-by-step instructions written for a non-programmer on a phone.

---

## Phase 0 — Foundations
- [x] 0.1 Set up the monorepo: `shared/`, `server/` (Node + Colyseus), `client/` (Phaser 4 +
      Vite + TypeScript), `web/`, `tests/`, lint + test scripts, Dockerfile for the server.
- [x] 0.2 Two browser tabs see each other's placeholder character move in one room.
- [x] 0.3 Server-authoritative movement with client prediction and smoothing. Abuse tests:
      fake teleport, speed hack and oversized/garbage messages are all rejected.
- [x] 0.4 Find and choose the art family (see CLAUDE.md asset rules): one CC0/CC-BY pack
      (prefer Kenney or a single itch.io/OpenGameArt family) covering medieval town, forest,
      characters and UI. Write `docs/STYLE.md` and `assets/CREDITS.md`. Import a first set.
- [x] 0.5 Deploy for testing: client to Cloudflare Pages, server reachable for testing.
      **[OWNER]** create free Cloudflare and Render accounts and connect this GitHub repo
      when asked (give exact taps/clicks).
- **Gate:** owner opens the link on their phone and a PC at the same time and both
  characters move together; teleport test passes.

## Phase 1 — The living tavern
- [x] 1.1 Find and import music and sound (CC0/CC-BY): tavern theme, overworld day/night,
      combat, UI clicks, coins, footsteps, fire, rain. Credit them. Build an audio manager
      with music/ambience/effects sliders and phone audio unlock.
- [x] 1.2 Tavern (Crossroads Inn) map in Tiled using the chosen pack; same map used for
      server collision. Virtual joystick + tap-to-move; WASD on PC.
- [x] 1.3 Guest play + account save (email magic link or managed auth). Date of birth at
      sign-up; under-13 blocked; minor flag stored.
- [x] 1.4 Character creator (body, hair, colours, outfit from the pack).
- [x] 1.5 Local + party chat, profanity filter, contact-info filter for minors, mute,
      block, report → admin queue. Abuse tests.
- [x] 1.6 Server world clock: day/night (2 real hours) with lighting; inn rooms to rent
      (safe logout, storage chest, respawn).
- [x] 1.7 NPCs with schedules (innkeeper, server, bard) and simple dialogue.
- [x] 1.8 Homepage on `web/` with real text ("Talesreach — free browser MMORPG, no download"),
      rules page, privacy policy, credits page. PWA install.
- **Gate:** 10 friends hang out 30 minutes on phones and PCs without bugs.

## Phase 2 — The adventure (public alpha)
- [x] 2.1 Chunk-streamed open world: town + forest + farmland + marsh edge; interiors as
      instances with short fade.
- [x] 2.2 Weather system (server-owned) with rain/fog/storm visuals, sounds and gameplay effects.
- [x] 2.3 Combat core: stamina, attack combos, dodge, block/parry, telegraphs, damage types,
      status effects, downed/revive, death rules by zone. Abuse tests for every combat message.
- [x] 2.4 Weapons: sword+shield, bow, staff with skills unlocked by use.
- [x] 2.5 Skill system (use-based, cap, milestones, titles) for combat + survival skills.
- [x] 2.6 Monsters from GAME_SPEC §5 with behaviours, spawns, drops; the Hollow Stag mini-boss.
- [x] 2.7 Inventory, equipment, durability, repairs; items with unique IDs; economy log.
- [x] 2.8 Survival: hunger, thirst, warmth, campfire cooking, camping.
- [x] 2.9 Gathering + basic crafting (cooking, smithing) and one vendor NPC.
- [x] 2.10 Quest board with generated jobs + 5 hand-written quests; NPC memory v1;
      NPC bounty board.
- [x] 2.11 Rented farm plot with 4 crops, watering, seasons.
- [x] 2.12 Low-data mode, quality setting, "world is waking up" screen, load test with
      50 bot players, fresh security review session.
- **Gate:** 10 people play an hour on mixed devices, nobody can teleport or dupe, half want
  to return. Then public launch on https://talesreach.playtalesreach.workers.dev and an itch.io page.

## Phase 3 — The society
- [x] 3.1 Player trading + market with listing fee and sales tax; orders board.
- [x] 3.2 All professions and crafting chains from GAME_SPEC §8; quality tiers; NPC jobs.
- [x] 3.3 Reputation per town/faction; Fame/Infamy; titles shown above names.
- [x] 3.4 Crime, Wanted levels, guards, fines/jail/pardon; PvP lawless zones; player
      bounties; bandit life + Thieves' Den with anti-grief rules.
- [x] 3.5 Guilds + guild chat.
- [x] 3.6a World expansion: enterable Smithy, General Store, Chapel, Watch House in the
      Crossroads (interiors behind a fade); the road east to a second town, Millbrook, with its
      own inn, market, NPCs and quests (see docs/RESEARCH.md).
- [x] 3.6b Player housing: the Hearthside Ward with plots; every house interior is its own
      instance; buy/rent, permissions (private/friends/guild/everyone), knock to visit,
      weekly upkeep from a strongbox, dormant instead of deleted.
- [x] 3.6c Build mode + furniture: craft furniture and garden pieces, place them on a grid in
      what you own (server-checked, unique ids, logged); house chest, bed, stations, farm beds,
      trophy wall; Rested bonus; Homeward charm.
- [x] 3.6d Guild treasury (logged deposits/withdrawals by rank) and guild halls with a shared
      chest, stations, banner and upgrades; upkeep from the treasury.
- [x] 3.7a Friendship with villagers (talk, gifts with loves/likes, quests), courting (adults
      only), proposal (home + ring), chapel wedding, NPC spouse at home with daily notes and gifts.
- [x] 3.7b Player friends and bonds (best friends / sworn siblings for everyone); player marriage
      (both 18+, friends 7+ days): shared house and chest, buff near each other, divorce.
- [x] 3.7c Adoption from the chapel orphanage; children who grow and help; family name and crest.
      Safety tests for every age rule.
- [x] 3.8 The Herald + Most Wanted public pages; Discord bot.
- [ ] 3.9 Cosmetic shop + supporter pass via Xsolla. **[OWNER]** sign up with Xsolla
      (and optionally Paystack) and add payout details when asked.
- **Gate:** two weeks with zero dupes in the economy log; 100 players online at once.

## Phase 4 — Kingdoms
- [x] 4.1 Titles, territories, offices with real powers (taxes, laws, appointments).
- [x] 4.2 NPC officials for empty seats; succession by election, rebellion or conquest.
- [x] 4.3 Player-owned inns and shops; kingdom treasuries; wars between kingdoms.
- [x] 4.4 Legacy system (play as heir) and dynasties.
- **Gate:** 200+ weekly active players.

## Phase 5 — The living world
- [x] 5.1 New regions (mountains, coast, ruins) and their monsters; dragon world boss.
- [x] 5.2 Seasonal festivals and rare world events calendar.
- [x] 5.3 Translations; more server regions; CrazyGames version with opt-in rewarded ads.
- [x] 5.4 Opt-in party voice chat (adults only) with moderation tools.
