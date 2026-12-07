import { describe, expect, it } from "vitest";
import { BAG_SIZE, LISTING_MS, ORDER_MS, listingFee, parseClientMessage, salesTax, sellerGets } from "@talesreach/shared";
import { openStore, type AccountStore } from "../server/src/db/store.js";

// Task 3.1: trading between players, the Trading Post and the orders board. Items keep their
// ids when they change hands, coins and items move in one transaction, and nothing can be copied.

const engines = [
  ["memory", () => openStore("", { engine: "memory" })],
  ["sql (pglite)", () => openStore("", { engine: "pglite" })],
] as const;

const NOW = Date.UTC(2026, 11, 1);

describe("trading rules (shared)", () => {
  it("fee and tax are small, whole coins, and the seller gets the rest", () => {
    expect(listingFee(10)).toBe(1);
    expect(listingFee(500)).toBe(10);
    expect(salesTax(100)).toBe(8);
    expect(salesTax(5)).toBe(0);
    expect(sellerGets(100)).toBe(92);
  });

  it("abuse: bad market and trade messages are refused by the schemas", () => {
    const id = "6f1c1a52-6d1b-4b7e-9a8b-0a1b2c3d4e5f";
    const bad: [string, unknown][] = [
      ["marketList", { id, price: 0 }],
      ["marketList", { id, price: -5 }],
      ["marketList", { id, price: 1.5 }],
      ["marketList", { id, price: 9_999_999 }],
      ["marketList", { id: "not-an-id", price: 5 }],
      ["marketList", { id, price: 5, seller: "someone" }],
      ["marketBuy", { listing: 1 }],
      ["marketBuy", { listing: -1, price: 5 }],
      ["orderPost", { def: "dragon_crown", qty: 1, price: 5 }],
      ["orderPost", { def: "iron_ore", qty: 0, price: 5 }],
      ["orderPost", { def: "iron_ore", qty: 99, price: 50_000 }],
      ["orderFill", { order: 1, qty: 0 }],
      ["tradeOffer", { items: [id, id], coins: 0 }],
      ["tradeOffer", { items: [], coins: -1 }],
      ["tradeOffer", { items: Array(7).fill(0).map((_, i) => id.slice(0, -1) + i), coins: 0 }],
      ["tradeInvite", { pid: "x" }],
      ["tradeAccept", { both: true }],
    ];
    for (const [type, payload] of bad) expect(parseClientMessage(type, payload).ok, JSON.stringify([type, payload])).toBe(false);
    expect(parseClientMessage("marketList", { id, price: 5 }).ok).toBe(true);
    expect(parseClientMessage("tradeOffer", { items: [id], coins: 10 }).ok).toBe(true);
  });
});

describe.each(engines)("trading store: %s", (_name, open) => {
  const setup = async () => {
    const s: AccountStore = (await open()).store;
    const a = (await s.createGuest("1990-01-01")).account;
    const b = (await s.createGuest("1990-01-01")).account;
    await s.reward(a.id, 200, "test");
    await s.reward(b.id, 200, "test");
    return { s, a, b };
  };
  const coins = async (s: AccountStore, id: string) => (await s.wallet(id)).coins;
  const total = async (s: AccountStore, ids: string[], def: string) => {
    let n = 0;
    for (const id of ids) n += (await s.inventory(id)).filter((i) => i.def === def).reduce((t, i) => t + i.qty, 0);
    return n;
  };

  it("a trade swaps whole stacks (same ids) and coins, all logged", async () => {
    const { s, a, b } = await setup();
    await s.grantItems(a.id, [{ def: "iron_ore", qty: 5 }, { def: "rusty_sword", qty: 1 }], "test");
    await s.grantItems(b.id, [{ def: "apple", qty: 3 }], "test");
    const ore = (await s.inventory(a.id)).find((i) => i.def === "iron_ore")!;
    const apples = (await s.inventory(b.id)).find((i) => i.def === "apple")!;
    const [ca, cb] = [await coins(s, a.id), await coins(s, b.id)];
    expect(await s.trade({ id: a.id, offer: { items: [ore.id], coins: 15 } }, { id: b.id, offer: { items: [apples.id], coins: 0 } })).toBe("ok");
    const bInv = await s.inventory(b.id);
    expect(bInv.find((i) => i.id === ore.id)).toMatchObject({ def: "iron_ore", qty: 5 });
    expect((await s.inventory(a.id)).find((i) => i.id === apples.id)).toMatchObject({ def: "apple", qty: 3 });
    expect(await coins(s, a.id)).toBe(ca - 15);
    expect(await coins(s, b.id)).toBe(cb + 15);
    expect((await s.economyLog(a.id)).at(-1)?.reason).toMatch(/^trade:/);
    expect((await s.itemLog(b.id)).some((l) => l.itemId === ore.id && l.qtyDelta === 5)).toBe(true);
    // The same offer again: those things have moved, so it's refused and nothing changes.
    expect(await s.trade({ id: a.id, offer: { items: [ore.id], coins: 0 } }, { id: b.id, offer: { items: [], coins: 0 } })).toBe("missing");
    expect(await total(s, [a.id, b.id], "iron_ore")).toBe(5);
  });

  it("abuse: trading things you don't have, coins you don't have, or into full bags is refused", async () => {
    const { s, a, b } = await setup();
    await s.grantItems(b.id, [{ def: "apple", qty: 1 }], "test");
    const apple = (await s.inventory(b.id)).find((i) => i.def === "apple")!;
    // a offers b's apple as if it were theirs.
    expect(await s.trade({ id: a.id, offer: { items: [apple.id], coins: 0 } }, { id: b.id, offer: { items: [], coins: 0 } })).toBe("missing");
    expect(await s.trade({ id: a.id, offer: { items: [], coins: 100_000 } }, { id: b.id, offer: { items: [], coins: 0 } })).toBe("poor");
    expect(await s.trade({ id: a.id, offer: { items: [], coins: 0 } }, { id: a.id, offer: { items: [], coins: 0 } })).toBe("missing");
    // Fill a's bags, then b tries to give a something.
    await s.grantItems(a.id, Array.from({ length: BAG_SIZE }, () => ({ def: "rusty_sword", qty: 1 })), "test");
    expect(await s.trade({ id: a.id, offer: { items: [], coins: 0 } }, { id: b.id, offer: { items: [apple.id], coins: 0 } })).toBe("full");
    expect((await s.inventory(b.id)).find((i) => i.id === apple.id)).toBeTruthy();
  });

  it("two trades of the same thing at once: only one can happen (no copies)", async () => {
    const { s, a, b } = await setup();
    const c = (await s.createGuest("1990-01-01")).account;
    await s.grantItems(a.id, [{ def: "iron_ingot", qty: 2 }], "test");
    const ingot = (await s.inventory(a.id)).find((i) => i.def === "iron_ingot")!;
    const results = await Promise.all([
      s.trade({ id: a.id, offer: { items: [ingot.id], coins: 0 } }, { id: b.id, offer: { items: [], coins: 0 } }),
      s.trade({ id: a.id, offer: { items: [ingot.id], coins: 0 } }, { id: c.id, offer: { items: [], coins: 0 } }),
      s.listItem(a.id, "Ann", ingot.id, 30, NOW),
    ]);
    expect(results.filter((r) => r === "ok").length).toBe(1);
    expect(await total(s, [a.id, b.id, c.id], "iron_ingot")).toBe(2);
  });

  it("listing: the item leaves your bags (fee paid); a buyer gets the same item, the seller the price less tax", async () => {
    const { s, a, b } = await setup();
    await s.grantItems(a.id, [{ def: "iron_sword", qty: 1 }], "test");
    const sword = (await s.inventory(a.id)).find((i) => i.def === "iron_sword")!;
    const before = await coins(s, a.id);
    expect(await s.listItem(a.id, "Ann", sword.id, 100, NOW)).toBe("ok");
    expect(await coins(s, a.id)).toBe(before - listingFee(100));
    // Listed: can't be moved, dropped, mended, sold to Bram or traded.
    expect(await s.moveItem(a.id, sword.id, 3)).toBe("missing");
    expect(await s.discardItem(a.id, sword.id, 1)).toBe("missing");
    expect((await s.repairItem(a.id, sword.id)).result).toBe("missing");
    expect(await s.exchange(a.id, { takeItem: { id: sword.id, qty: 1 }, coins: 10, reason: "sell:trader" })).toBe("missing");
    expect(await s.trade({ id: a.id, offer: { items: [sword.id], coins: 0 } }, { id: b.id, offer: { items: [], coins: 0 } })).toBe("missing");
    expect(await s.listItem(a.id, "Ann", sword.id, 50, NOW)).toBe("missing");

    const view = await s.marketView(b.id, NOW);
    const listing = view.listings.find((l) => l.def === "iron_sword")!;
    expect(listing).toMatchObject({ seller: "Ann", price: 100, mine: false });
    expect(await s.buyListing(a.id, listing.id, 100, NOW)).toBe("own");
    expect(await s.buyListing(b.id, listing.id, 1, NOW)).toBe("changed");
    const [sa, sb] = [await coins(s, a.id), await coins(s, b.id)];
    expect(await s.buyListing(b.id, listing.id, 100, NOW)).toBe("ok");
    expect(await s.buyListing(b.id, listing.id, 100, NOW)).toBe("gone");
    expect((await s.inventory(b.id)).find((i) => i.id === sword.id)?.def).toBe("iron_sword");
    expect(await coins(s, b.id)).toBe(sb - 100);
    expect(await coins(s, a.id)).toBe(sa + sellerGets(100));
    expect((await s.economyLog(a.id)).at(-1)?.reason).toBe(`market_sale:${listing.id}`);
    expect((await s.marketView(b.id, NOW)).listings).toHaveLength(0);
  });

  it("two buyers at once: exactly one gets it, the other keeps their coins", async () => {
    const { s, a, b } = await setup();
    const c = (await s.createGuest("1990-01-01")).account;
    await s.reward(c.id, 200, "test");
    await s.grantItems(a.id, [{ def: "wolf_pelt", qty: 1 }], "test");
    const pelt = (await s.inventory(a.id)).find((i) => i.def === "wolf_pelt")!;
    await s.listItem(a.id, "Ann", pelt.id, 40, NOW);
    const id = (await s.marketView(b.id, NOW)).listings[0]!.id;
    const [cb, cc] = [await coins(s, b.id), await coins(s, c.id)];
    const results = await Promise.all([s.buyListing(b.id, id, 40, NOW), s.buyListing(c.id, id, 40, NOW)]);
    expect(results.sort()).toEqual(["gone", "ok"]);
    expect((await coins(s, b.id)) + (await coins(s, c.id))).toBe(cb + cc - 40);
    expect(await total(s, [a.id, b.id, c.id], "wolf_pelt")).toBe(1);
  });

  it("take a listing back; too many listings is refused; old listings come back as parcels", async () => {
    const { s, a, b } = await setup();
    await s.reward(a.id, 500, "test");
    await s.grantItems(a.id, Array.from({ length: 9 }, () => ({ def: "rusty_sword", qty: 1 })), "test");
    const swords = (await s.inventory(a.id)).filter((i) => i.def === "rusty_sword");
    for (let i = 0; i < 8; i++) expect(await s.listItem(a.id, "Ann", swords[i]!.id, 10, NOW)).toBe("ok");
    expect(await s.listItem(a.id, "Ann", swords[8]!.id, 10, NOW)).toBe("too many");
    const mine = (await s.marketView(a.id, NOW)).listings.filter((l) => l.mine);
    expect(mine).toHaveLength(8);
    expect(await s.cancelListing(b.id, mine[0]!.id)).toBe("gone");
    expect(await s.cancelListing(a.id, mine[0]!.id)).toBe("ok");
    expect((await s.inventory(a.id)).filter((i) => i.def === "rusty_sword" && /^b\d+$/.test(i.place))).toHaveLength(2);
    // A week later: the rest become parcels, hidden from buyers.
    expect(await s.expireMarket(NOW + LISTING_MS + 1)).toBe(7);
    expect((await s.marketView(b.id, NOW + LISTING_MS + 1)).listings).toHaveLength(0);
    const view = await s.marketView(a.id, NOW + LISTING_MS + 1);
    expect(view.parcels).toHaveLength(7);
    expect(await s.collectParcels(a.id)).toEqual({ moved: 7, left: 0 });
    expect(await total(s, [a.id], "rusty_sword")).toBe(9);
  });

  it("orders: coins held, filled in part from another player's bags as parcels, the rest refunded", async () => {
    const { s, a, b } = await setup();
    const start = await coins(s, a.id);
    expect(await s.postOrder(a.id, "Ann", "iron_ore", 10, 6, NOW)).toBe("ok");
    expect(await coins(s, a.id)).toBe(start - 60 - listingFee(60));
    const order = (await s.marketView(b.id, NOW)).orders[0]!;
    expect(order).toMatchObject({ buyer: "Ann", def: "iron_ore", qty: 10, price: 6, mine: false });
    // Not enough ore yet; filling your own order is refused.
    expect((await s.fillOrder(b.id, order.id, 4, NOW)).result).toBe("missing");
    expect((await s.fillOrder(a.id, order.id, 1, NOW)).result).toBe("own");
    await s.grantItems(b.id, [{ def: "iron_ore", qty: 7 }], "test");
    const sb = await coins(s, b.id);
    const r = await s.fillOrder(b.id, order.id, 4, NOW);
    expect(r).toEqual({ result: "ok", n: 4, coins: sellerGets(24), tax: salesTax(24) });
    expect(await coins(s, b.id)).toBe(sb + sellerGets(24));
    expect((await s.inventory(b.id)).find((i) => i.def === "iron_ore")!.qty).toBe(3);
    expect((await s.marketView(a.id, NOW)).parcels).toEqual([expect.objectContaining({ def: "iron_ore", qty: 4 })]);
    expect((await s.marketView(a.id, NOW)).orders[0]!.qty).toBe(6);
    // Cancel: the coins for the 6 still wanted come back.
    const ca = await coins(s, a.id);
    expect(await s.cancelOrder(b.id, order.id)).toBe("gone");
    expect(await s.cancelOrder(a.id, order.id)).toBe("ok");
    expect(await coins(s, a.id)).toBe(ca + 36);
    expect((await s.fillOrder(b.id, order.id, 1, NOW)).result).toBe("gone");
    expect(await s.collectParcels(a.id)).toEqual({ moved: 1, left: 0 });
    expect(await total(s, [a.id, b.id], "iron_ore")).toBe(7);
  });

  it("orders run out after a week and give their coins back; can't post more than you have", async () => {
    const { s, a } = await setup();
    expect(await s.postOrder(a.id, "Ann", "apple", 99, 500, NOW)).toBe("poor");
    expect(await s.postOrder(a.id, "Ann", "apple", 5, 2, NOW)).toBe("ok");
    const after = await coins(s, a.id);
    expect(await s.expireMarket(NOW + ORDER_MS + 1)).toBe(1);
    expect(await coins(s, a.id)).toBe(after + 10);
    expect((await s.economyLog(a.id)).at(-1)?.reason).toMatch(/^order_expired:/);
  });
});
