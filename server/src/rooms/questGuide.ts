import type { Client } from "@colyseus/core";
import { MAP_TITLES, MONSTER_PLURALS, TILE_SIZE as TILE, nextDoor, type ClientMessage, type GameMap, type QuestMonster, type QuestTarget } from "@talesreach/shared";
import { SPAWNS } from "../world/monsters.js";
import type { ActiveQuest, Journal } from "./quests.js";

export interface QuestGuideHooks {
  maps: Record<string, GameMap>;
  journal(sid: string): Journal | undefined;
  player(sid: string): { map: string; x: number; y: number } | undefined;
  /** Where an NPC is right now (and on which map). */
  npc(id: string): { map: string; x: number; y: number; name: string } | undefined;
  client(sid: string): Client | undefined;
  reject(client: Client, reason: string): void;
  /** How many of an item the player carries (for "bring" quests). */
  carrying(sid: string, def: string): number;
}

/**
 * "Bring" quests: where the things are found. Iron bars are smelted from ore at an anvil, so
 * the arrow leads to ore first, then to the anvil.
 */
const SOURCES: Record<string, { point: string; label: string; from?: { def: string; per: number; point: string; label: string } }> = {
  mushroom: { point: "node_mushroom", label: "Find mushrooms" },
  herbs: { point: "node_herb", label: "Find herbs" },
  berries: { point: "node_berry", label: "Pick berries" },
  logs: { point: "node_log", label: "Chop logs" },
  iron_ore: { point: "node_ore", label: "Mine iron ore" },
  iron_ingot: { point: "anvil", label: "Smelt iron bars at the anvil", from: { def: "iron_ore", per: 1, point: "node_ore", label: "Mine iron ore" } },
};

interface Goal {
  map: string;
  x: number;
  y: number;
  label: string;
}

const title = (map: string) => MAP_TITLES[map as keyof typeof MAP_TITLES] ?? map;

/**
 * The quest arrow (owner request). Each player may follow one of their own active quests; once a
 * second the server works out where it points and tells only that player, only when it changes.
 * Hunts point at the middle of a hunting ground (the quest text names it already) — never at
 * single monsters or spawn details.
 */
export class QuestGuide {
  private readonly tracking = new Map<string, string>();
  private readonly lastSent = new Map<string, string>();

  constructor(private readonly h: QuestGuideHooks) {}

  track(client: Client, msg: ClientMessage<"questTrack">) {
    const sid = client.sessionId;
    if (msg.id === null) {
      this.tracking.delete(sid);
    } else {
      if (!this.h.journal(sid)?.active.some((q) => q.id === msg.id)) return this.h.reject(client, "quest not active");
      this.tracking.set(sid, msg.id);
    }
    this.lastSent.delete(sid);
    this.refresh(sid);
  }

  leave(sid: string) {
    this.tracking.delete(sid);
    this.lastSent.delete(sid);
  }

  update() {
    for (const sid of this.tracking.keys()) this.refresh(sid);
  }

  /** Work out the arrow for one player and send it if it moved. */
  refresh(sid: string) {
    const id = this.tracking.get(sid);
    const p = this.h.player(sid);
    if (!p) return;
    let target: QuestTarget | null = null;
    const q = id ? this.h.journal(sid)?.active.find((a) => a.id === id) : undefined;
    if (id && !q) this.tracking.delete(sid); // handed in or given up: the arrow goes away
    if (q) {
      const goal = this.goal(q, p, sid);
      if (goal) target = this.onThisMap(q.id, goal, p.map);
    }
    const key = target ? `${target.quest}|${Math.round(target.x / 8)}|${Math.round(target.y / 8)}|${target.label}` : "";
    if (this.lastSent.get(sid) === key) return;
    this.lastSent.set(sid, key);
    this.h.client(sid)?.send("questTarget", target);
  }

  /** The real goal: the next unfinished hunt or place, else whoever takes the quest back. */
  private goal(q: ActiveQuest, p: { map: string; x: number; y: number }, sid: string): Goal | null {
    for (let i = 0; i < q.objectives.length; i++) {
      const o = q.objectives[i]!;
      const have = q.progress[i] ?? 0;
      if (o.type === "visit" && have < 1) {
        for (const [map, m] of Object.entries(this.h.maps)) {
          const pt = m.points.find((x) => x.name === o.place);
          if (pt) return { map, x: pt.x, y: pt.y, label: o.label };
        }
      }
      if (o.type === "kill" && have < o.count) {
        // The nearest hunting ground: on this map if there is one, otherwise the first elsewhere.
        const grounds = SPAWNS.filter((s) => s.kind === o.monster || s.mix?.kind === o.monster);
        const centre = (s: (typeof SPAWNS)[number]) => ({ x: ((s.area.x0 + s.area.x1 + 1) / 2) * TILE, y: ((s.area.y0 + s.area.y1 + 1) / 2) * TILE });
        const here = grounds.filter((s) => s.map === p.map).sort((a, b) => Math.hypot(centre(a).x - p.x, centre(a).y - p.y) - Math.hypot(centre(b).x - p.x, centre(b).y - p.y))[0];
        const s = here ?? grounds[0];
        if (s) return { map: s.map, ...centre(s), label: `Hunt ${MONSTER_PLURALS[o.monster as QuestMonster] ?? o.monster}` };
      }
    }
    // Things still to gather (or make): the nearest place to find them.
    for (const o of q.objectives) {
      if (o.type !== "bring") continue;
      const have = this.h.carrying(sid, o.def);
      if (have >= o.count) continue;
      const src = SOURCES[o.def];
      if (!src) continue;
      const need = src.from && this.h.carrying(sid, src.from.def) < (o.count - have) * src.from.per ? src.from : src;
      const spot = this.nearest(need.point, p);
      if (spot) return { ...spot, label: need.label };
    }
    // Everything to hunt, reach or gather is done: back to the giver.
    if (q.giver === "board") {
      const boards = Object.entries(this.h.maps).flatMap(([map, m]) => m.points.filter((pt) => pt.type === "quest_board").map((pt) => ({ map, x: pt.x, y: pt.y })));
      const b = boards.find((x) => x.map === p.map) ?? boards[0];
      return b ? { ...b, label: "Hand in at the quest board" } : null;
    }
    const npc = this.h.npc(q.giver);
    return npc ? { map: npc.map, x: npc.x, y: npc.y, label: `Return to ${npc.name}` } : null;
  }

  /** The nearest map point of a type: on this map if there is one, else on the closest map by doors. */
  private nearest(type: string, p: { map: string; x: number; y: number }): { map: string; x: number; y: number } | null {
    const here = (this.h.maps[p.map]?.points ?? []).filter((pt) => pt.type === type).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
    if (here) return { map: p.map, x: here.x, y: here.y };
    for (const [map, m] of Object.entries(this.h.maps)) {
      if (map === "house" || !nextDoor(this.h.maps, p.map, map)) continue;
      const pt = m.points.find((x) => x.type === type);
      if (pt) return { map, x: pt.x, y: pt.y };
    }
    return null;
  }

  /** On this map: the goal itself, or the door that leads towards it. */
  private onThisMap(quest: string, goal: Goal, here: string): QuestTarget | null {
    if (goal.map === here) return { quest, x: Math.round(goal.x), y: Math.round(goal.y), label: goal.label, door: false };
    const door = nextDoor(this.h.maps, here, goal.map);
    if (!door) return null;
    const via = typeof door.props.to === "string" ? door.props.to : goal.map;
    return {
      quest,
      x: Math.round(door.x + door.width / 2),
      y: Math.round(door.y + door.height / 2),
      label: `${goal.label} — way to ${title(via === goal.map ? goal.map : via)}`,
      door: true,
    };
  }
}
