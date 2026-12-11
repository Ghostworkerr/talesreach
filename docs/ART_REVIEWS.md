# Art reviews (newest first)

Scored by the art director against `docs/ART_DIRECTION.md` from screenshots of the fixed gallery
scenes (`npm run shots`).

## 2026-12-07 — 2D v5 body-aware labels, side spots, amber light — overall 7.1/10 (no line under 7)

World 7, Buildings 7, Characters 7, NPCs 7, Monsters 8, Props 7, Lighting 7, Weather 7, UI in world 7 (was 6), Cohesion 7. No regressions.
Fragile 7s to improve next: firelight on grass reads lime (make the tint ground-aware); pointer ticks are faint and missing on upward moves; the stepped snow-to-grass border in greyspire and the hard grass rectangles in ruins-night. Also wanted: a ridge and chimney on the big roofs, a 1-px outline on the faded player, more varied NPC shirts, and stall awnings seated on their counters.

## 2026-12-07 — 2D v4 nearest-first labels, 12-ring firelight — overall 7.0/10

UI 6 (Hale unnamed; Frost Giant over Yara; detached fallback names); the banding is fixed, but the light turned salmon-pink. Both were fixed in v5.

## 2026-12-07 — 2D v3 shingles, amber firelight, body-aware labels — overall 6.9/10 (v2: 6.8)

| Line | v2 | v3 | Most important fix |
|---|:-:|:-:|---|
| World / tiles | 7 | 7 | Snow-to-grass and ruin-grass edge tiles (greyspire, ruins-night). |
| Buildings | 6 | 7 | Shingles work; add a ridge cap and chimney on the big roofs. |
| Characters | 7 | 7 | 1-px outline on the faded player. |
| NPCs | 7 | 7 | Vary shirts/tabards (too much orange/brown; Hale and Brienne both white). |
| Monsters | 8 | 8 | — |
| Props / life | 7 | 7 | Seat the stall awning on its counter. |
| Lighting & night | 6 | 7 | Stacked discs band into rings; light on grass goes lime. Smooth gradient, redder tint. |
| Weather | 7 | 7 | Snow caps on pines and rocks. |
| UI in world | 6 | **5** | Regression: avoidance hid most names (people: none; Tamsin, Hale, Hugo, Mira, nearest monster). More placement spots, hide only in real crowds, nearest first. |
| Cohesion | 7 | 7 | Labels first, then light falloff. |

Fixed for v4: names are placed nearest-to-you first and try seven spots (own, up, either side, up-sides, two up, under the feet) before hiding; firelight is 12 faint redder rings instead of 4 strong ones.

## 2026-12-07 — 2D v2 — overall 6.8/10 (v1: 5.7)

Under 7: Buildings 6 (flat orange roofs), Lighting 6 (white wash, no warm sources), UI 6 (names covering bodies). Fixed in v3: shingled roofs, warm firelight, window glow and grave lanterns, labels avoid bodies.

## 2026-12-07 — 2D v1 baseline (Phaser view, `npm run shots -- <dir> --2d`) — overall 5.7/10
| Line | Score | Key issue |
|---|:-:|---|
| World / tiles | 5 | Black autotile corners at path/sand/water edges; grey cobble instead of snow in Greyspire. |
| Buildings | 5 | Grass showing inside cottage gable roofs; big roofs are flat slabs. |
| Characters | 7 | Clean doll; hidden behind trees with no outline. |
| NPCs | 7 | Varied, but several share orange/brown shirts. |
| Monsters | 8 | Distinct silhouettes; health bars across bodies. |
| Props / life | 6 | Stalls read as flags; lollipop hedges; fishing line on grass. |
| Lighting & night | 5 | No window glow; green-tinted player light; flat ruins. |
| Weather | 5 | Snow over cobble; rocks unfilled. |
| UI in world | 3 | Overlapping labels; bubble over names; inconsistent monster names; empty-looking bars. |
| Cohesion | 6 | Black gaps and roof holes in most shots. |

## 2026-12-07 — v10 waterline, label anchoring, grave lanterns — overall 7.1/10 (no line under 7)
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 7 | Labels anchored to their creatures; no overlaps or misattribution. Tamsin unnamed under a bubble in life; Goblin Shaman small and flat. |
| Character variety | 7 | Unchanged: Sly Wren cube, alike guards, Bandit sword. |
| Architecture | 7 | Inn chairs and bed good; inn front windows and bare hall walls remain. |
| Nature & props | 8 | Dense varied farms, round murky ponds, dressed market and camp. |
| Lighting & mood | 7 | millbrook-night lovely; ruins-night needed visible lantern pools (added after this review: lanterns on every grave and cross). |
| Consistency | 7 | Saltcove waterline clean, labels fixed, greyspire path smooth. Remaining: greyspire grass blocks (softened after this review), ruins pillar see-through. |
| Faithfulness | 7 | Layouts kept; smuggler on its side. |
| Polish | 7 | Most scenes shareable; ruins-night, greyspire bottom, bare lower millbrook square hold it back. |

**Top 5 next:** ruins-night warm pools + mossy cobble; greyspire snow/grass edges; character pass (Sly Wren face, guard colours, Bandit sword, upright smuggler, bigger Goblin Shaman); inn front variety and hall dressing; small dressing (speaker's name, fishing into water, rowboat in frame, well and cart in millbrook square).

**Regressions:** none.

## 2026-12-07 — v9 crops, ponds, snow path, interiors — overall 7.0/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 7 | No overlaps; bubble clear of labels. But monsters-small labels drifted onto the wrong creature (Bog Lurker over the Goblin Shaman); Tamsin unnamed under a bubble. |
| Character variety | 7 | Unchanged: Sly Wren cube, alike guards, Bandit sword. |
| Architecture | 7 | Inn interior much better: chairs with backs, a real bed, darkness outside. Inn front windows and bare hall walls hold it back. |
| Nature & props | 8 | Farms lovely (tidy 3D plots), round pond with murky shallows, market and camp hold up. |
| Lighting & mood | 7 | millbrook-night lovely; ruins-night unchanged. |
| Consistency | 6 | Greyspire path, inn void and pond rim fixed. New: square patches on the saltcove waterline; greyspire snow/grass blocks; rectangular see-through on the ruins pillar. |
| Faithfulness | 7 | Farms now match 2D; smuggler on its side. |
| Polish | 7 | Farms, life, market, inn hall, people, forest, millbrook-night shareable; ruins-night not yet. |

**Top 5 next:** saltcove waterline patches; greyspire snow/grass edges; ruins pillar fade + warm lights; labels above their own creature; inn front variety and hall dressing.

**Regressions:** saltcove square patches; misattributed monster labels; Tamsin's name hidden.

## 2026-12-07 — v8 shorelines, market life, camp — overall 6.8/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 7 | All labels inside the screen; life reads well (target ring, bubble, camp). Goblin Shaman / Bog Lurker labels collide in monsters-small; a bubble covers Tamsin's label. |
| Character variety | 7 | Unchanged: Sly Wren a faceless cube, three alike white-helmet guards, Bandit sword unreadable from above. |
| Architecture | 7 | Thatch great. Inn front ~10 identical windows; inn hall unchanged; inn-beds beds don't read as beds. |
| Nature & props | 7 | Bunting, crates, sacks, hay; tent, campfire ring, gathering spots, vegetable plot. Farms shot still sparse; pond's white rim reads as ice; no rowboat in saltcove frame. |
| Lighting & mood | 7 | millbrook-night lovely; ruins-night unchanged and murky. |
| Consistency | 6 | Saltcove coast finally smooth. Still: greyspire stepped snow borders + grey band; dithered pillar fade in ruins-night; brown void beside inn-beds; label overlap. |
| Faithfulness | 7 | Layouts kept; smuggler on its side; fishing line ends on dry grass in the gallery. |
| Polish | 6 | life is the most shareable shot so far. Not yet: inn-beds void, greyspire, farms, ruins-night, bare millbrook square. |

**Top 5 next:** greyspire smooth snow borders; ruins-night soft fade + more warm lights; labels never overlap after clamping, bubbles above labels; fill/darken the inn void and make beds read as beds; dense 3D crop rows in farms.

**Regressions:** monsters-small label collision; bubble over a label; inn-beds void; icy pond rim.

## 2026-12-07 — v7 thatch, shorelines, labels — overall 6.8/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 7 | Every name shown, none overlap. New: labels pushed sideways ran off-screen (Sparring Scarecrow, Goblin Shaman cut at the left edge). |
| Character variety | 7 | Unchanged: Sly Wren a green cube; Hale, Brienne, Orla alike; Bandit's sword hard to read from above. |
| Architecture | 7 | Big step: thatch reads as ragged straw with a bound ridge roll. Inn front still ~10 identical windows; inn interior bare. |
| Nature & props | 7 | Octagon pond reads as a pond; bigger driftwood, shell clusters. No rowboat in frame; flat empty beach; sparse crops. |
| Lighting & mood | 7 | millbrook-night lovely. ruins-night: one candle pool and the lantern, otherwise murky blue. |
| Consistency | 6 | Saltcove coast still stair-stepped with green flecks; greyspire stepped snow borders and grey path band; dithered pillar fade in ruins-night; clipped labels. |
| Faithfulness | 7 | Layouts kept; smuggler still looks tipped over. |
| Polish | 6 | Wide shots hold it back: bare stepped beach, two stalls on an empty plaza, blank snow, sparse farms. |

**Top 5 next:** truly smooth coast and snow edges; keep labels on screen and near their owner; fill the wide shots (rowboat, fuller square, dense crops); ruins-night warmth and no dithered fade; break up the inn front and furnish the inside.

**Regressions:** labels pushed off-screen (fixed since with a screen-edge clamp).

## 2026-12-07 — v6 snow, edges, beach, warm night — overall 6.8/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 7 | No overlapping labels anywhere; giant clear of Yara. But crowded labels now hide: Goblin Shaman, Lark and a Straw Dummy unnamed. |
| Character variety | 7 | Bandit now green-hooded with a sack, distinct from the Cultist; sword hard to read from above. Sly Wren cube; three white guards. |
| Architecture | 7 | Unchanged: identical inn windows, plank-like thatch, bare inn interior. |
| Nature & props | 7 | Saltcove has driftwood, shells, seaweed, rocks; calmer sea. Props too small; no rowboat in frame; cross-shaped pond; sparse crops. |
| Lighting & mood | 7 | Candle-lit tomb throws a warm pool; lantern reads warm. Ruins still mostly blue on blue. |
| Consistency | 6 | Snow grid gone; paths and plazas now soft and wavy. Still stair-stepped: shoreline (green flecks), greyspire snow borders, pond; dithered pillar fade. |
| Faithfulness | 7 | Layouts kept; gallery clean; smuggler still reads as lying down. |
| Polish | 6 | Saltcove better but still a flat sand sheet with confetti props; Millbrook square bare; greyspire blank white. |

**Top 5 next:** smooth shoreline/snow/pond stair-steps; bigger beach props, rowboat, wet-sand band; never hide hostile names; fuller square and farms; more warm sources in the ruins.

**Regressions:** hiding labels left hostiles unnamed.

## 2026-12-07 — v5 water, labels, night warmth — overall 6.8/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 7 | Labels mostly separate (training-yard, millbrook, inn-front); wolves and boar read without labels. Fragile: Goblin Shaman/Bog Lurker touch; Frost Giant covers Yara; Bandit still a box. |
| Character variety | 7 | Strongest monster line-up yet (S-body serpent, Ashmaw, golem, giant, stag). Sly Wren a green cube; three white-helmet guards; Bandit and Cultist similar boxes. |
| Architecture | 7 | Unchanged: varied roofs, porches, chimneys, lit windows. Inn front a long identical window row; thatch reads as planks; inn interior bare. |
| Nature & props | 7 | Water glints and sea foam. Saltcove beach empty; pond a hard stepped cross; crops sparse; Millbrook square bare. |
| Lighting & mood | 7 | Up from 6: millbrook-night lovely; ruins-night has a lantern pool. Fragile: pool reads white-grey; no second warm source; flat dark-green rectangles. |
| Consistency | 6 | Pixel-staircase edges now the loudest bug (shoreline with a green lip, stepped pond, greyspire snow grid and edges); dithered wedge on a ruins pillar; gallery clipping. |
| Faithfulness | 7 | Layouts kept; Ashmaw in frame; sea shows at Saltcove; smuggler still looks tipped over. |
| Polish | 6 | Shareable: people, forest, millbrook-night, monsters-big. Wide day shots empty; Saltcove glints read as rain streaks. |

**Top 5 next:** smooth ground edges (shore, pond, snow, path) and drop the green lip; Saltcove dressing (dock, boat, nets, driftwood) with calmer glints; ruins-night warm accents; label padding and gallery staging; thatch texture, inn front, fuller squares.

**Regressions:** gallery staging (giant over Yara, Ashmaw in the house, crab and wolf in crates); busy glints at Saltcove.

## 2026-12-07 — v4 ground, monsters, see-through — overall 6.6/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 7 | Enemies read from above (cultist hood, ghoul claws, smuggler hat); silhouettes behind walls. Some labels still collide (Yara/Bram, Goblin Shaman/Bog Lurker). |
| Character variety | 7 | Monsters clearly their own kinds; villagers distinct. |
| Architecture | 7 | Varied roofs and plaster; big halls get porches, signs, chimneys. Inn front still a long run of identical windows; thatch looks like planks. |
| Nature & props | 7 | Meadow-green grass, leafy tufts, hedges, snowy grey-blue rocks. |
| Lighting & mood | 6 | Warmer day sun. Night grass looked unlit; ruins-night lacks contrast and a warm accent. |
| Consistency | 6 | Ghosts showed behind crates; ground edges are pixel staircases; snow shows a tile grid. |
| Faithfulness | 7 | Layouts kept; dragon was off-frame in the line-up. |
| Polish | 6 | Flat water with no shoreline or ripples; Saltcove has no coastal props; smuggler looked lying down. |

## 2026-12-07 — v3 nature, light, variety — overall 6.4/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 6 | Every object now reads as what it is; labels ~16 px. Short of 7: Ghoul hidden behind the ruin wall and a crab under a tree (label only); labels collide; bars cross labels; Bandit/Cultist/Smuggler weak from above. |
| Character variety | 7 | Real colour range in people.png; monsters split better. Still one body shape; three white-armour guards look alike. |
| Architecture | 7 | Mixed terracotta, deep red, thatch and slate roofs; two-storey hall with two chimneys and a sign. Inn front still long and repetitive; thatch looks like planks; inn interior unchanged. |
| Nature & props | 6 | Up from 3: lovely forest, fruit trees, chunky hedges, snowy pines, 3D dead trees. Crops shrank to specks; tufts look like black scratches; water and sand flat; stalls read as flags; tan rocks on snow. |
| Lighting & mood | 6 | Up from 4: millbrook-night is the best image yet; ruins moonlit. Bright unlit grass patches at night; neon-lime day grass; near-black shadows; grey snow with a grid. |
| Consistency | 6 | Up from 4: no paper/3D clash. Pixel-tile ground edges under smooth models; unlit night grass; label overlaps; hard wedge in the see-through on a pillar. |
| Faithfulness | 7 | Same layouts; real trees, hedges, stalls. Crops nearly gone; Saltcove lacks coastal props. |
| Polish | 6 | people, forest, millbrook-night, beside-building shareable; wide day shots still prototype-like (neon fields, flat water, empty plazas). |

**Top 5 next:** ground pass (calmer grass, softer edges, white snow, better water); night grass bug; hidden-creature outlines and label/bar layout; visible crops, green tufts, bigger flowers; enemy silhouettes from above and break up the inn front.

**Regressions:** crops became specks; grass went neon lime; night grass unlit; bigger labels collide more.

## 2026-12-07 — v2 real buildings — overall 4.9/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 6 | Buildings read at a glance (gable, door, windows, chimney). Weak enemies (Bandit, Cultist, Smuggler, Ghoul, Shaman, Lurker) still need labels; outdoor labels ~10 px. |
| Character variety | 6 | Unchanged from v1: too many pale villagers, Sly Wren a charcoal box, one body shape. |
| Architecture | 6 | Up from 2 — biggest jump. Stone footing, timber frame, plank doors, shuttered windows, tiled roofs, chimneys; ruins are mossy stacked stone. Short of 7: one kit, one colour scheme; inn is a long flat box with ~14 identical windows; details too small at game zoom; inn interior unchanged. |
| Nature & props | 3 | Unchanged: trees, bushes, rocks, crops, stalls still flat cards. |
| Lighting & mood | 4 | Unchanged: flat day, dim grey night, grey snow. |
| Consistency | 4 | Up from 3: no false see-through on buildings; but 3D houses next to paper trees clash; dither artefacts; grass seams. |
| Faithfulness | 6 | Buildings in the same places as 2D; trees/crops/stalls still stand-ins; no local styles. |
| Polish | 4 | beside-building and people shots are shareable; wide shots still prototype. |

**To reach 7:** 3D trees/bushes/hedges/rocks/crops/stalls/fences/grass tufts; warm sun + cool shadows, moonlit nights with lantern/window light, white snow; building variety (roof colours, thatch, stone, two storeys, local styles), break up the inn (porch, sign, two chimneys), bigger lanterns; labels ≥14 px, bars above names, hidden-creature outlines, fix weak enemies, saturated villager colours; smooth fade, no seams, Ashmaw placement.

**Regressions:** none; the style clash between 3D houses and flat trees is now the most visible problem.

## 2026-12-07 — v1 people and monsters — overall 3.9/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 5 | Up from 3. Most creatures now read without labels in the close-ups (boar, rat, scarecrow, troll, golem, giant, Ashmaw). At gameplay zoom people are ~30 px cubes; ~six enemies still need their label; buildings still roofless shells. |
| Character variety | 6 | Up from 1 — biggest gain. Guards' helmets and plumes, beards, straw hats, tools; all 21 monster kinds have their own model. Weak: same block body for everyone, too many pale grey/white villagers, dark humanoids (Sly Wren, Bandit, Cultist, Smuggler) collapse into one charcoal box. |
| Architecture | 2 | Unchanged: open roofless shells, flat zig-zag roof cards, no doors/windows/chimneys. |
| Nature & props | 3 | Unchanged: trees, hedges, bushes, crops still flat cards. New scarecrow and dummies are proper 3D. |
| Lighting & mood | 4 | Unchanged: flat daylight, night is just dim, snow is grey tiles, hard dark shadows. |
| Consistency | 3 | Up from 2: people and monsters are one voxel family, which makes the paper trees clash harder. Ghoul hidden behind stone at night; health bars over labels; Ashmaw covers neighbours. |
| Faithfulness | 5 | Up from 4: identity of people and monsters restored; buildings/trees/crops still stand-ins. |
| Polish | 3 | Up from 2: people.png is the first shareable image; world shots still look like a prototype. |

**Overall 3.9/10.** Must-fix: Readability, Architecture, Nature & props, Lighting, Consistency, Faithfulness, Polish.

**Monster-by-monster** — reads well: scarecrow, dummy, rat, boar, troll, golem, giant, skeleton, stag, Ashmaw. Still weak: Bandit (box — needs hood, mask, weapon), Cultist (needs tall pointed-hood robe, glowing eyes, candle), Smuggler (posed lying down; needs bandana/tricorn, coat, sack), Ghoul (hunch, long arms, green-grey, glowing eyes), Goblin Shaman (upright, headdress, glowing staff), Sea Serpent (one continuous S-curve, raised head, fins), Harpy, Grey Wolf (raise head, ears, bushy tail), Shore Crab (bigger claws, eye-stalks, stronger red), Bog Lurker, Goblin Scout (ears, weapon).

**Top 5 next:** 1) real buildings; 2) 3D trees/bushes/hedges/crops/props; 3) fix weak enemy silhouettes; 4) clarity at gameplay zoom (labels ≥14 px on screen, bars above names, outline for hidden monsters, more saturated villager colours); 5) lighting — warm sun/cool shadows, moonlit nights with lanterns, white snow.

**Regressions:** louder style clash with paper trees; bars covering labels; labels too small outdoors; Ashmaw oversized in the gallery.

## 2026-12-07 — v0 baseline — overall 2.6/10
| Line | Score | Evidence |
|---|:-:|---|
| Readability | 3 | Every monster (boar, wolf, troll, golem, giant…) is the same grey-brown box, told apart only by labels; dummies and scarecrow are that same box. |
| Character variety | 1 | ~19 villagers/players in just two looks (purple tunic or brown tunic, brown hair); no hair styles, beards, hats or job clothing. |
| Architecture | 2 | Houses are open roofless shells with flat zig-zag roof cards; no doors, windows or chimneys. Inn interior is the best. |
| Nature & props | 3 | Trees, bushes, hedges, stalls are flat pixel-art cards; crops are flat sprites. |
| Lighting & mood | 4 | Inn hearth glow is cosy; daylight flat, night is just dimmed grey, snow barely reads. |
| Consistency | 2 | Pixel cards mixed with smooth boxes everywhere; walls cut away when the player isn't hidden; overlapping name labels; grid seams on grass. |
| Faithfulness | 4 | Layout matches the 2D maps well; identity (outfits, hair, monster looks) lost. |
| Polish | 2 | Nobody would screenshot these except maybe the inn interior. |

**Top 5 to fix:** (1) a distinct model per monster kind, sized properly; (2) people built from their
appearance, villagers with job props; (3) real buildings — closed pitched roofs with overhang,
chimney, framed door and windows, stone base; walls only fade where they actually hide you;
(4) 3D trees/bushes/hedges/crops/stalls instead of cards; (5) mood lighting — warm sun / cool
shadows, moonlight and lanterns at night, real snow. Also: overlapping labels, grass seams.

## 2026-12-11 — Skill effects and combat animations (3D) — v1 5.0 → v2 6.3 → v3 7.3
- v1: glowing additive trails all read lime on grass, too big, covered names; roll body vanished; guard edge-on; bow flat.
- v2: effects rebuilt from small two-tone cubes in a real palette (physical cream/brown, fire, frost, lightning), drawn under names; tucked roll about the hips; hex ward faces the camera; Meteor is a falling voxel rock; Frost Nova has ice shards.
- v3: solid 12–14-cube crescents with bright tip cubes that hold before fading; darker edges; closed rings; longer staffs; bigger sparks and dust. No 3D line under 7.
- Applied after v3: 36-cube rings, continuous thrust streaks, Thunder Palm zigzag bolt, dark-edged dust.
- Open: 2D effects are event-driven and the 2D gallery can't freeze them yet (2D weapons read now; 2D trails recoloured to the same palette). Power Shot bow still lies flat mid-draw.

## 2026-12-11 — Skill effects and animations, 2D view — v1 4.0 → v3 6.8, then fixed
- The 2D gallery couldn't show moves (its stand-in room had no player state, and lunges made figures drift); fixed, so 2D effects can be reviewed now.
- 2D trails, rings and charge-up motes are now chunky pixel squares in the same palette as 3D (core, darker rim, white tip), held long enough to read.
- After the v3 notes: spins step through facing frames (front, side, back, side) and rolls turn in whole quarter-turns, so no sprite is ever drawn at an in-between angle; Thrust is a tapered pixel wedge with a white tip burst. (The "||" marks were name-label leader lines, not stray art.)
- The bow is held upright on both Shot and Power Shot in 3D (new "moves-bow" close-up scene).
