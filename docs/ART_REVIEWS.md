# Art reviews (newest first)

Scored by the art director against `docs/ART_DIRECTION.md` from screenshots of the fixed gallery
scenes (`npm run shots`).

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
