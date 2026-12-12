import { audio } from "../audio";

/**
 * A small cutscene system (docs/DESIGN_NOTES.md): scenes are written as data,
 * shown with letterbox bars, narration that types itself out, a tap to go on,
 * and a Skip button. Quests reuse it later for dialogue scenes.
 */
export type CutsceneStep =
  | { narrate: string }
  | { say: string; speaker: string }
  | { pan: { x: number; y: number }; ms: number; wait?: boolean }
  | { wait: number };

export interface CutsceneHooks {
  /** Move the world camera smoothly to a point (world pixels). */
  pan(x: number, y: number, ms: number): void;
}

const TYPE_MS_PER_CHAR = 28;

/** Resolves true if the player skipped (so a run of scenes can be skipped as a whole). */
export function playCutscene(root: HTMLElement, steps: CutsceneStep[], hooks: CutsceneHooks): Promise<boolean> {
  return new Promise((resolve) => {
    let skipped = false;
    const scene = document.createElement("div");
    scene.className = "cutscene";
    scene.innerHTML = `
      <div class="bar top"></div><div class="bar bottom"></div>
      <p class="narration" aria-live="polite"></p>
      <div class="dialogue panel" hidden><span class="speaker"></span><p class="line"></p></div>
      <p class="hint">Tap to continue ▸</p>
      <button class="btn skip" type="button">Skip ▸▸</button>`;
    root.append(scene);
    requestAnimationFrame(() => scene.classList.add("on"));
    // While a scene plays: taps are for the story, not for walking (play-test: a tap to go on
    // walked a young player out of the inn), and panels behind it stay out of the way.
    document.body.classList.add("in-cutscene");

    const narration = scene.querySelector<HTMLElement>(".narration")!;
    const dialogue = scene.querySelector<HTMLElement>(".dialogue")!;
    const speaker = scene.querySelector<HTMLElement>(".speaker")!;
    const line = scene.querySelector<HTMLElement>(".line")!;
    const hint = scene.querySelector<HTMLElement>(".hint")!;

    let index = -1;
    let typing: { el: HTMLElement; full: string; timer: number } | null = null;
    let waitTimer = 0;
    let done = false;

    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(typing?.timer);
      clearTimeout(waitTimer);
      scene.classList.remove("on");
      scene.classList.add("off");
      setTimeout(() => document.body.classList.remove("in-cutscene"), 450);
      setTimeout(() => scene.remove(), 450);
      // Play-test: a tap meant for "Skip" or the story text that lands just after the scene ends
      // must not open whatever sits underneath (the Skip button is over the top row of buttons).
      const swallow = (e: Event) => {
        e.stopPropagation();
        e.preventDefault();
      };
      document.addEventListener("click", swallow, true);
      setTimeout(() => document.removeEventListener("click", swallow, true), 700);
      resolve(skipped);
    };

    const type = (el: HTMLElement, text: string) => {
      el.textContent = "";
      hint.classList.remove("show");
      let i = 0;
      const timer = window.setInterval(() => {
        i++;
        el.textContent = text.slice(0, i);
        if (i >= text.length) {
          clearInterval(timer);
          typing = null;
          hint.classList.add("show");
          readOn(text);
        }
      }, TYPE_MS_PER_CHAR);
      typing = { el, full: text, timer };
    };

    // Play-test (a young player who doesn't know to tap): once a line is on screen, it moves on by
    // itself after time enough to read it. Tapping still goes on at once.
    const readOn = (text: string) => {
      clearTimeout(waitTimer);
      waitTimer = window.setTimeout(next, Math.max(2600, 900 + text.length * 55));
    };

    const next = () => {
      if (done) return;
      clearTimeout(waitTimer);
      index++;
      const step = steps[index];
      if (!step) return finish();
      if ("narrate" in step) {
        dialogue.hidden = true;
        narration.hidden = false;
        type(narration, step.narrate);
        audio.play("page", { volume: 0.35 });
      } else if ("say" in step) {
        narration.hidden = true;
        dialogue.hidden = false;
        speaker.textContent = step.speaker;
        type(line, step.say);
      } else if ("pan" in step) {
        hooks.pan(step.pan.x, step.pan.y, step.ms);
        if (step.wait) waitTimer = window.setTimeout(next, step.ms);
        else next();
      } else {
        waitTimer = window.setTimeout(next, step.wait);
      }
    };

    // Tap: finish typing first, then go on (only while text is on screen).
    scene.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest(".skip")) return;
      if (typing) {
        clearInterval(typing.timer);
        typing.el.textContent = typing.full;
        const full = typing.full;
        typing = null;
        hint.classList.add("show");
        readOn(full);
        return;
      }
      const step = steps[index];
      if (step && ("narrate" in step || "say" in step)) next();
    });
    scene.querySelector(".skip")!.addEventListener("click", () => {
      audio.play("click", { volume: 0.5 });
      skipped = true;
      finish();
    });
    document.addEventListener(
      "keydown",
      function onKey(e) {
        if (done) return document.removeEventListener("keydown", onKey);
        if (e.key === "Escape") {
          skipped = true;
          finish();
        }
        else if (e.key === "Enter" || e.key === " ") scene.click();
      },
    );

    next();
  });
}
