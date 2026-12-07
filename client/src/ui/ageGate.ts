import { account, ApiError } from "../account";
import { audio } from "../audio";
import { t } from "../i18n";

/**
 * First-visit screen: asks for date of birth before any account exists.
 * Neutral wording (it does not say which age is needed), so it can't be gamed.
 * Resolves once the device has an account.
 */
export function showAgeGate(root: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "overlay";
    const panel = document.createElement("form");
    panel.className = "panel gate";
    panel.setAttribute("aria-labelledby", "gate-title");

    if (account.isBlocked()) {
      panel.innerHTML = `<h1 id="gate-title">Talesreach</h1><p>${t("gate.tooYoung")}</p>`;
      overlay.append(panel);
      root.append(overlay);
      return; // never resolves: no account is created
    }

    const year = new Date().getFullYear();
    const MONTHS = t("gate.months").split(",");
    const opts = (from: number, to: number, label: (n: number) => string) =>
      Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => {
        const n = from < to ? from + i : from - i;
        return `<option value="${n}">${label(n)}</option>`;
      }).join("");
    panel.innerHTML = `
      <h1 id="gate-title">${t("gate.title")}</h1>
      <p>${t("gate.intro")}</p>
      <fieldset class="dob">
        <legend>${t("gate.dob")}</legend>
        <label><span>${t("gate.day")}</span><select name="day" required><option value="">${t("gate.day")}</option>${opts(1, 31, String)}</select></label>
        <label><span>${t("gate.month")}</span><select name="month" required><option value="">${t("gate.month")}</option>${opts(1, 12, (n) => MONTHS[n - 1] ?? String(n))}</select></label>
        <label><span>${t("gate.year")}</span><select name="year" required><option value="">${t("gate.year")}</option>${opts(year, year - 100, String)}</select></label>
      </fieldset>
      <p class="error" role="alert"></p>
      <button class="btn" type="submit">${t("gate.enter")}</button>
      <p class="small">${t("gate.otherDevice")}</p>`;
    overlay.append(panel);
    root.append(overlay);

    const error = panel.querySelector<HTMLElement>(".error")!;
    const button = panel.querySelector<HTMLButtonElement>("button")!;
    panel.addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(panel);
      const d = Number(f.get("day"));
      const m = Number(f.get("month"));
      const y = Number(f.get("year"));
      if (!d || !m || !y) {
        error.textContent = t("gate.pick");
        audio.play("error");
        return;
      }
      const dob = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      button.disabled = true;
      button.textContent = t("gate.opening");
      try {
        await account.createGuest(dob);
        audio.play("confirm");
        overlay.classList.add("leaving");
        setTimeout(() => overlay.remove(), 250);
        resolve();
      } catch (err) {
        button.disabled = false;
        button.textContent = t("gate.enter");
        if (err instanceof ApiError && err.code === "too_young") {
          panel.innerHTML = `<h1>Talesreach</h1><p>${t("gate.tooYoung")}</p>`;
        } else if (err instanceof ApiError && err.code === "invalid_request") {
          error.textContent = t("gate.badDate");
        } else {
          error.textContent = t("waking.retry");
        }
      }
    });
  });
}
