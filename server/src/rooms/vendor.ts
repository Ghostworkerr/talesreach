import type { Client } from "@colyseus/core";
import { ADULT_ONLY_ITEMS, ITEMS, VENDOR_DAILY_CAP, WONT_DEAL, ageGroup, policyFor, isBagPlace, type ClientMessage, type ItemView, type VendorId, priceFor, standingLevel, standingOf } from "@talesreach/shared";
import { getAccountStore } from "../services.js";
import type { Account } from "../db/store.js";
import { SUPPLY_RECOVER_MS, VENDOR_DEFS, vendorBuyPrice } from "../world/vendors.js";
import { treasury } from "../treasury.js";

const FORGE_GOODS = new Set(["iron_ore", "iron_ingot"]);
const FISH = new Set(["raw_fish", "cooked_fish"]);

export interface VendorHooks {
  /** Task 5.2: festivals raise what shops pay (food at the harvest). */
  sellBonus?(def: string): number;
  account(sessionId: string): Account | undefined;
  reject(client: Client, reason: string): void;
  /** Is the player standing next to that NPC? */
  nearNpc(client: Client, npc: string): boolean;
  sendWallet(client: Client): Promise<unknown>;
  refreshInventory(sessionId: string): Promise<ItemView[]>;
  /** They traded with this vendor's NPC (NPC memory, task 2.10). */
  traded?(sessionId: string, npc: string): void;
  /** Standing points with the shop's town or guild (prices follow it, task 3.3). */
  standing?(sessionId: string, npc: string): number;
  /** Will this vendor deal with them at all? (The fence only knows the infamous, task 3.4.) */
  allowed?(sessionId: string, vendor: string): boolean;
  /** Does the shopkeeper dislike them too much to deal with them at all (society opinions)? */
  refuses?(sessionId: string, npc: string): boolean;
}

/** Start of today (UTC) — the daily selling cap resets then. */
export const dayStart = (now: number) => Math.floor(now / 86_400_000) * 86_400_000;

/**
 * NPC shops (task 2.9). The client asks to see the shop, buy N of something or sell N of one
 * of its items; the server checks you're at the stall, sets every price, and does the swap in
 * one transaction (coins and items, both logged). Selling is capped per day and pays less the
 * more of a thing the vendor has been sold lately.
 */
export class Vendors {
  /** Recently sold units per vendor and item kind (they "use them up" over time). */
  private readonly supply = new Map<string, { units: number; at: number }>();
  private readonly inFlight = new Set<string>();

  constructor(private readonly h: VendorHooks) {}

  private supplyOf(vendor: VendorId, def: string, now: number): number {
    const s = this.supply.get(`${vendor}:${def}`);
    if (!s) return 0;
    const recovered = Math.floor((now - s.at) / SUPPLY_RECOVER_MS);
    return Math.max(0, s.units - recovered);
  }

  private addSupply(vendor: VendorId, def: string, units: number, now: number) {
    this.supply.set(`${vendor}:${def}`, { units: this.supplyOf(vendor, def, now) + units, at: now });
  }

  /** Has nobody sold this vendor any of that lately? (The board posts deliveries for those.) */
  isShortOf(vendor: VendorId, def: string, now = Date.now()): boolean {
    return this.supplyOf(vendor, def, now) === 0;
  }

  /**
   * The kingdoms' laws at the capitals' stalls (docs/WORLDS_AND_KINGDOMS.md): Frosthold's forge
   * tithe makes ore and iron bars cheaper at Hammerfast; Saltmere pays half again for fish at
   * Gullhaven, less the harbour fee (which goes to Saltmere's treasury).
   */
  private costFactor(vendor: VendorId, def: string): number {
    if (vendor === "cap_frosthold" && FORGE_GOODS.has(def)) return 1 - policyFor("frosthold", "forgeTithe") / 100;
    return 1;
  }
  private payFactor(vendor: VendorId, def: string): { pay: number; fee: number } {
    if (vendor === "cap_saltmere" && FISH.has(def)) {
      const fee = policyFor("saltmere", "harbourFee") / 100;
      return { pay: 1.5 * (1 - fee), fee: 1.5 * fee };
    }
    return { pay: 1, fee: 0 };
  }
  private shopPrice(vendor: VendorId, def: string, base: number, points: number): number {
    return Math.max(1, Math.round(priceFor(base, points) * this.costFactor(vendor, def)));
  }

  /** What the vendor pays for one more of this kind right now. */
  buyPrice(vendor: VendorId, def: string, now = Date.now()): number {
    const d = ITEMS[def];
    return d ? Math.floor(vendorBuyPrice(d.value, VENDOR_DEFS[vendor].buyShare, this.supplyOf(vendor, def, now)) * (this.h.sellBonus?.(def) ?? 1) * this.payFactor(vendor, def).pay) : 0;
  }

  /** Total for selling `qty` (each unit sold lowers the price of the next). */
  saleTotal(vendor: VendorId, def: string, qty: number, now = Date.now()): number {
    const d = ITEMS[def];
    if (!d) return 0;
    const base = this.supplyOf(vendor, def, now);
    let total = 0;
    const bonus = (this.h.sellBonus?.(def) ?? 1) * this.payFactor(vendor, def).pay;
    for (let i = 0; i < qty; i++) total += Math.floor(vendorBuyPrice(d.value, VENDOR_DEFS[vendor].buyShare, base + i) * bonus);
    return total;
  }

  /** The harbour's share of a fish sale at Gullhaven (into Saltmere's treasury). */
  harbourShare(vendor: VendorId, def: string, paid: number): number {
    const f = this.payFactor(vendor, def);
    return f.fee > 0 && f.pay > 0 ? Math.round((paid * f.fee) / f.pay) : 0;
  }

  async open(client: Client, msg: ClientMessage<"shopOpen">, items?: ItemView[]) {
    const account = this.h.account(client.sessionId);
    const v = VENDOR_DEFS[msg.vendor];
    if (!account || !v) return;
    if (!this.h.nearNpc(client, v.npc)) return this.h.reject(client, "too far");
    if (this.h.allowed && !this.h.allowed(client.sessionId, msg.vendor)) return this.h.reject(client, "doesn't know you");
    if (this.h.refuses?.(client.sessionId, v.npc)) return this.h.reject(client, WONT_DEAL);
    const now = Date.now();
    const bag = items ?? (await getAccountStore().inventory(account.id));
    const earned = await getAccountStore().vendorEarnings(account.id, dayStart(now));
    const offers: Record<string, number> = {};
    for (const it of bag) if (isBagPlace(it.place) && (ITEMS[it.def]?.value ?? 0) > 0) offers[it.id] = this.buyPrice(msg.vendor, it.def, now);
    client.send("shop", {
      vendor: msg.vendor,
      name: v.name,
      stock: Object.entries(v.stock)
        .filter(([def]) => !(ADULT_ONLY_ITEMS.includes(def) && ageGroup(account.dob) !== "adult"))
        .map(([def, price]) => ({ def, price: this.shopPrice(msg.vendor, def, price, this.h.standing?.(client.sessionId, v.npc) ?? 0) })),
      standing: standingOf(this.h.standing?.(client.sessionId, v.npc) ?? 0),
      offers,
      earned,
      cap: VENDOR_DAILY_CAP,
    });
  }

  async buy(client: Client, msg: ClientMessage<"buy">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const v = VENDOR_DEFS[msg.vendor];
    if (!account || !v) return;
    if (!this.h.nearNpc(client, v.npc)) return this.h.reject(client, "too far");
    if (this.h.allowed && !this.h.allowed(client.sessionId, msg.vendor)) return this.h.reject(client, "doesn't know you");
    if (this.h.refuses?.(client.sessionId, v.npc)) return this.h.reject(client, WONT_DEAL);
    const base = v.stock[msg.def];
    if (!base) return this.h.reject(client, "not sold here");
    if (ADULT_ONLY_ITEMS.includes(msg.def) && ageGroup(account.dob) !== "adult") return this.h.reject(client, "adults only");
    const points = this.h.standing?.(sid, v.npc) ?? 0;
    if (standingLevel(points) === 0) return this.h.reject(client, "won't serve you");
    const price = this.shopPrice(msg.vendor, msg.def, base, points);
    if (this.inFlight.has(sid)) return this.h.reject(client, "busy");
    this.inFlight.add(sid);
    try {
      const total = price * msg.qty;
      const result = await getAccountStore().exchange(account.id, { give: [{ def: msg.def, qty: msg.qty }], coins: -total, reason: `buy:${msg.def}` });
      if (result !== "ok") return this.h.reject(client, result === "poor" ? "not enough coins" : result === "full" ? "bags full" : result);
      client.send("bought", { def: msg.def, qty: msg.qty, total });
      this.h.traded?.(sid, v.npc);
      client.send("sound", { name: "coins" });
      await this.h.sendWallet(client);
      const items = await this.h.refreshInventory(sid);
      await this.open(client, { vendor: msg.vendor }, items);
    } finally {
      this.inFlight.delete(sid);
    }
  }

  async sell(client: Client, msg: ClientMessage<"sell">) {
    const sid = client.sessionId;
    const account = this.h.account(sid);
    const v = VENDOR_DEFS[msg.vendor];
    if (!account || !v) return;
    if (!this.h.nearNpc(client, v.npc)) return this.h.reject(client, "too far");
    if (this.h.allowed && !this.h.allowed(client.sessionId, msg.vendor)) return this.h.reject(client, "doesn't know you");
    if (this.h.refuses?.(client.sessionId, v.npc)) return this.h.reject(client, WONT_DEAL);
    if (this.inFlight.has(sid)) return this.h.reject(client, "busy");
    this.inFlight.add(sid);
    try {
      const store = getAccountStore();
      const item = (await store.inventory(account.id)).find((i) => i.id === msg.id);
      if (!item || !isBagPlace(item.place)) return this.h.reject(client, "missing");
      if (msg.qty > item.qty) return this.h.reject(client, "too many");
      if ((ITEMS[item.def]?.value ?? 0) <= 0) return this.h.reject(client, "worthless");
      const now = Date.now();
      const room = VENDOR_DAILY_CAP - (await store.vendorEarnings(account.id, dayStart(now)));
      // Sell as many as fit under today's cap.
      let qty = msg.qty;
      while (qty > 0 && this.saleTotal(msg.vendor, item.def, qty, now) > room) qty -= 1;
      if (qty <= 0) return this.h.reject(client, "vendor cap");
      const total = this.saleTotal(msg.vendor, item.def, qty, now);
      const result = await store.exchange(account.id, { takeItem: { id: item.id, qty }, coins: total, reason: `sell:${item.def}` });
      if (result !== "ok") return this.h.reject(client, result);
      this.addSupply(msg.vendor, item.def, qty, now);
      const harbour = this.harbourShare(msg.vendor, item.def, total);
      if (harbour > 0) void treasury("saltmere").add(harbour, "fee:harbour").catch(() => undefined);
      client.send("sold", { def: item.def, qty, total, capped: qty < msg.qty });
      this.h.traded?.(sid, v.npc);
      client.send("sound", { name: "coins2" });
      await this.h.sendWallet(client);
      const items = await this.h.refreshInventory(sid);
      await this.open(client, { vendor: msg.vendor }, items);
    } finally {
      this.inFlight.delete(sid);
    }
  }
}
