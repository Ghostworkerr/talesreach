import { audio, type AudioSettings } from "../audio";
import { account, ApiError } from "../account";
import { FPS_CAPS, autoGraphics, prefs, type Prefs, type Quality } from "../prefs";
import { LANGS, LANG_NAMES, REGION_NAMES } from "@talesreach/shared";
import { t } from "../i18n";
import { currentRegion, serverRegions } from "../net";
import { isPortal } from "../portal";

/** Gear button + settings panel (sound sliders). Built as HTML so it's sharp and accessible. */
export function mountSettings(root: HTMLElement) {
  const button = document.createElement("button");
  button.className = "btn square icon-btn";
  button.type = "button";
  button.setAttribute("aria-label", t("set.title"));
  button.setAttribute("aria-expanded", "false");
  button.textContent = "⚙";

  const panel = document.createElement("div");
  panel.id = "settings";
  panel.className = "panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", t("set.title"));

  const title = document.createElement("h2");
  title.textContent = t("set.title");
  panel.append(title);

  const rows: Record<"music" | "ambience" | "effects", { input: HTMLInputElement; out: HTMLOutputElement }> =
    {} as never;
  for (const [key, label] of [
    ["music", t("set.music")],
    ["ambience", t("set.ambience")],
    ["effects", t("set.effects")],
  ] as const) {
    const row = document.createElement("label");
    row.className = "slider-row";
    const name = document.createElement("span");
    name.textContent = label;
    const input = document.createElement("input");
    input.type = "range";
    input.min = "0";
    input.max = "100";
    input.step = "5";
    const out = document.createElement("output");
    input.addEventListener("input", () => {
      audio.set({ [key]: Number(input.value) / 100 } as Partial<AudioSettings>);
    });
    input.addEventListener("change", () => audio.play("select", { volume: 0.6 }));
    row.append(name, input, out);
    panel.append(row);
    rows[key] = { input, out };
  }

  const muteRow = document.createElement("label");
  muteRow.className = "toggle-row";
  const muteText = document.createElement("span");
  muteText.textContent = t("set.mute");
  const mute = document.createElement("input");
  mute.type = "checkbox";
  mute.addEventListener("change", () => audio.set({ muted: mute.checked }));
  muteRow.append(muteText, mute);
  panel.append(muteRow);

  const render = (s: AudioSettings) => {
    for (const key of ["music", "ambience", "effects"] as const) {
      const pct = Math.round(s[key] * 100);
      rows[key].input.value = String(pct);
      rows[key].out.value = `${pct}`;
    }
    mute.checked = s.muted;
  };
  render(audio.settings);
  audio.onChange(render);

  panel.append(graphicsSection());
  panel.append(languageSection());
  panel.append(accountSection());
  // Portals don't allow links out of the game (task 5.3).
  if (!isPortal()) {
    const links = document.createElement("p");
    links.className = "note links";
    links.innerHTML = `<a href="/rules.html" target="_blank" rel="noopener">${t("set.rules")}</a> · <a href="/privacy.html" target="_blank" rel="noopener">${t("set.privacy")}</a> · <a href="/credits.html" target="_blank" rel="noopener">${t("set.credits")}</a> · <a href="/">${t("set.home")}</a>`;
    panel.append(links);
  }

  const setOpen = (open: boolean) => {
    panel.classList.toggle("open", open);
    button.setAttribute("aria-expanded", String(open));
    audio.play(open ? "open" : "close", { volume: 0.7 });
  };
  button.addEventListener("click", () => setOpen(!panel.classList.contains("open")));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && panel.classList.contains("open")) setOpen(false);
  });

  root.append(button, panel);
}

/** Task 5.3: language, and (when there are several) which world server. Changing either reloads. */
function languageSection(): HTMLElement {
  const box = document.createElement("section");
  box.className = "language";
  const row = document.createElement("label");
  row.className = "select-row";
  const name = document.createElement("span");
  name.textContent = `🌐 ${t("set.language")}`;
  const pick = document.createElement("select");
  pick.innerHTML = [`<option value="auto">${t("set.auto")}</option>`, ...LANGS.map((l) => `<option value="${l}">${LANG_NAMES[l]}</option>`)].join("");
  pick.value = prefs.get().lang;
  pick.addEventListener("change", () => {
    prefs.set({ lang: pick.value });
    audio.play("select", { volume: 0.6 });
    setTimeout(() => location.reload(), 250);
  });
  row.append(name, pick);
  box.append(row);

  const regions = serverRegions();
  if (regions.length > 1) {
    const rRow = document.createElement("label");
    rRow.className = "select-row";
    const rName = document.createElement("span");
    rName.textContent = `🗺️ ${t("set.server")}`;
    const rPick = document.createElement("select");
    const now = currentRegion();
    rPick.innerHTML = [`<option value="auto">${t("set.auto")}${now ? ` (${REGION_NAMES[now] ?? now})` : ""}</option>`, ...regions.map((r) => `<option value="${r.id}">${REGION_NAMES[r.id] ?? r.id}</option>`)].join("");
    rPick.value = prefs.get().region;
    rPick.addEventListener("change", () => {
      prefs.set({ region: rPick.value });
      try {
        sessionStorage.removeItem("talesreach.region");
      } catch {
        /* private mode */
      }
      setTimeout(() => location.reload(), 250);
    });
    rRow.append(rName, rPick);
    const note = document.createElement("p");
    note.className = "note";
    note.textContent = t("set.serverNote");
    box.append(rRow, note);
  }
  return box;
}

/** Quality (Low/Medium/High) and Low-data mode (task 2.12). */
function graphicsSection(): HTMLElement {
  const box = document.createElement("section");
  box.className = "graphics";
  const qRow = document.createElement("div");
  qRow.className = "quality-row";
  const qName = document.createElement("span");
  qName.textContent = t("set.quality");
  const group = document.createElement("div");
  group.className = "seg";
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", "Graphics quality");
  const buttons = new Map<Quality, HTMLButtonElement>();
  for (const [q, label] of [
    ["low", t("set.low")],
    ["medium", t("set.medium")],
    ["high", t("set.high")],
  ] as const) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.textContent = label;
    b.setAttribute("role", "radio");
    b.addEventListener("click", () => {
      prefs.set({ quality: q });
      audio.play("select", { volume: 0.6 });
      b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
    });
    buttons.set(q, b);
    group.append(b);
  }
  qRow.append(qName, group);

  const dRow = document.createElement("label");
  dRow.className = "toggle-row";
  const dText = document.createElement("span");
  dText.textContent = t("set.lowData");
  const data = document.createElement("input");
  data.type = "checkbox";
  data.addEventListener("change", () => prefs.set({ lowData: data.checked }));
  dRow.append(dText, data);

  // 3D upgrade step 2: the opt-in 3D beta view.
  const vRow = document.createElement("div");
  vRow.className = "quality-row";
  const vName = document.createElement("span");
  vName.textContent = t("set.view");
  const vGroup = document.createElement("div");
  vGroup.className = "seg";
  vGroup.setAttribute("role", "radiogroup");
  vGroup.setAttribute("aria-label", t("set.view"));
  const views = new Map<"2d" | "3d", HTMLButtonElement>();
  for (const [v, label] of [
    ["2d", t("set.view2d")],
    ["3d", t("set.view3d")],
  ] as const) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.textContent = label;
    b.setAttribute("role", "radio");
    b.addEventListener("click", () => {
      prefs.set({ view: v });
      audio.play("select", { volume: 0.6 });
      b.animate([{ transform: "scale(0.9)" }, { transform: "scale(1)" }], { duration: 140 });
    });
    views.set(v, b);
    vGroup.append(b);
  }
  vRow.append(vName, vGroup);
  const vNote = document.createElement("p");
  vNote.className = "note";
  vNote.textContent = t("set.view3dNote");

  // 3D upgrade step 4: shadows, reduced effects, frame-rate cap, auto-detect.
  const toggle = (label: string, get: (p: Prefs) => boolean, set: (on: boolean) => Partial<Prefs>) => {
    const row = document.createElement("label");
    row.className = "toggle-row";
    const text = document.createElement("span");
    text.textContent = label;
    const box = document.createElement("input");
    box.type = "checkbox";
    box.addEventListener("change", () => prefs.set(set(box.checked)));
    row.append(text, box);
    return { row, sync: (p: Prefs) => (box.checked = get(p)) };
  };
  const shadows = toggle(t("set.shadows"), (p) => p.shadows, (on) => ({ shadows: on }));
  const reduced = toggle(t("set.reduced"), (p) => p.effects === "reduced", (on) => ({ effects: on ? "reduced" : "full" }));
  const fRow = document.createElement("div");
  fRow.className = "quality-row";
  const fName = document.createElement("span");
  fName.textContent = t("set.fps");
  const fGroup = document.createElement("div");
  fGroup.className = "seg";
  fGroup.setAttribute("role", "radiogroup");
  fGroup.setAttribute("aria-label", t("set.fps"));
  const caps = new Map<number, HTMLButtonElement>();
  for (const cap of FPS_CAPS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.textContent = cap === 0 ? t("set.fpsMax") : String(cap);
    b.setAttribute("role", "radio");
    b.addEventListener("click", () => {
      prefs.set({ fpsCap: cap });
      audio.play("select", { volume: 0.6 });
    });
    caps.set(cap, b);
    fGroup.append(b);
  }
  fRow.append(fName, fGroup);
  const auto = document.createElement("button");
  auto.type = "button";
  auto.className = "btn small auto-detect";
  auto.textContent = `✨ ${t("set.autoDetect")}`;
  const autoNote = document.createElement("p");
  autoNote.className = "note";
  autoNote.hidden = true;
  auto.addEventListener("click", () => {
    const pick = autoGraphics(detectGpu());
    prefs.set(pick);
    audio.play("select", { volume: 0.6 });
    autoNote.hidden = false;
    autoNote.textContent = t("set.autoDone", { view: pick.view === "3d" ? t("set.view3d") : t("set.view2d"), quality: t(`set.${pick.quality}`) });
    auto.animate([{ transform: "scale(0.92)" }, { transform: "scale(1)" }], { duration: 160 });
  });

  const render = (p: Prefs) => {
    shadows.sync(p);
    reduced.sync(p);
    for (const [cap, b] of caps) {
      b.classList.toggle("on", p.fpsCap === cap);
      b.setAttribute("aria-checked", String(p.fpsCap === cap));
    }
    for (const [v, b] of views) {
      b.classList.toggle("on", p.view === v);
      b.setAttribute("aria-checked", String(p.view === v));
    }
    vNote.hidden = p.view !== "3d";
    for (const [q, b] of buttons) {
      b.classList.toggle("on", p.quality === q);
      b.setAttribute("aria-checked", String(p.quality === q));
    }
    data.checked = p.lowData;
  };
  render(prefs.get());
  prefs.onChange(render);
  box.append(qRow, dRow, vRow, vNote, shadows.row, reduced.row, fRow, auto, autoNote);
  return box;
}

/** "Your save": show a save code for other devices, or use one from another device. */
function accountSection(): HTMLElement {
  const box = document.createElement("section");
  box.innerHTML = `
    <h3>${t("set.saveTitle")}</h3>
    <div class="account-row"><button class="btn" type="button" data-act="code">${t("set.showCode")}</button></div>
    <div class="code-out" hidden>
      <p class="code" aria-live="polite"></p>
      <p class="note">${t("set.codeNote")}</p>
    </div>
    <h3>${t("set.useCodeTitle")}</h3>
    <div class="field">
      <input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="14"
        placeholder="ABCD-EFGH-JKMN" aria-label="Save code" />
      <button class="btn" type="button" data-act="login">${t("set.use")}</button>
    </div>
    <p class="note" data-msg role="status"></p>`;
  const msg = box.querySelector<HTMLElement>("[data-msg]")!;
  const out = box.querySelector<HTMLElement>(".code-out")!;
  box.querySelector<HTMLButtonElement>('[data-act="code"]')!.addEventListener("click", async () => {
    try {
      const code = await account.saveCode();
      out.hidden = false;
      out.querySelector(".code")!.textContent = code;
      audio.play("page");
    } catch {
      msg.textContent = t("set.codeFail");
      audio.play("error");
    }
  });
  const input = box.querySelector<HTMLInputElement>('input[name="code"]')!;
  box.querySelector<HTMLButtonElement>('[data-act="login"]')!.addEventListener("click", async () => {
    try {
      await account.loginWithCode(input.value);
      msg.textContent = t("set.welcomeBack");
      audio.play("confirm");
      setTimeout(() => location.reload(), 600);
    } catch (e) {
      msg.textContent =
        e instanceof ApiError && e.status === 429 ? t("set.tooMany") : t("set.badCode");
      audio.play("error");
    }
  });
  return box;
}

/** What this device's graphics can do (for Auto-detect): WebGL 2 and the graphics chip's name. */
function detectGpu() {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  let webgl2 = false;
  let renderer: string | undefined;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    webgl2 = !!gl;
    if (gl) {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    /* no WebGL */
  }
  return {
    webgl2, renderer, deviceMemory: nav.deviceMemory, cores: nav.hardwareConcurrency, saveData: nav.connection?.saveData,
    mobile: /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent),
  };
}
