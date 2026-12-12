import { z } from "zod";

/**
 * Table service at the inns (owner request): sit at a table, order from the menu, and the server
 * (Tobin at the Crossroads Inn, Rowan at the Mill Wheel) walks over and puts the dish on the table
 * in front of you, where everyone can see it. Tap it to eat; an empty plate is left behind.
 * Dishes are not items: they can't be carried off, traded or sold, only eaten at the table.
 */
export interface TableMenu {
  /** The NPC who waits on tables. */
  waiter: string;
  /** Dish (food item id) → price in coins. */
  dishes: Record<string, number>;
}

export const TABLE_MENUS: Record<string, TableMenu> = {
  inn: { waiter: "server", dishes: { bread: 3, apple: 2, cooked_meat: 7, baked_potato: 5, mushroom_stew: 10, ale: 4, apple_juice: 2 } },
  millbrook_inn: { waiter: "host", dishes: { bread: 2, apple: 2, cooked_fish: 6, baked_potato: 4, mushroom_stew: 9, ale: 3, apple_juice: 2 } },
};
/** How long a served dish stays on the table (then it's cleared away). */
export const DISH_MS = 10 * 60_000;
/** An empty plate lingers this long after you eat. */
export const EMPTY_PLATE_MS = 30_000;
/** Dishes waiting on the table (or on their way) per player. */
export const MAX_DISHES = 3;
/** Reach: you eat what's on the table right in front of you. */
export const DISH_RANGE = 32;
/** The waiter gives up the walk after this long (blocked) and serves anyway. */
export const SERVE_TIMEOUT_MS = 25_000;

/** Where the dish goes for a seat: on the table tile in front of the chair. */
export function dishSpot(seatType: string, x: number, y: number): { x: number; y: number } {
  return seatType === "seat_n" ? { x, y: y - 12 } : { x, y: y + 12 };
}

export const OrderMealMessage = z.object({ dish: z.string().regex(/^[a-z_]{2,24}$/) }).strict();
export const EatDishMessage = z.object({ id: z.string().regex(/^dish_\d{1,9}$/) }).strict();
