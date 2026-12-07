import type { Room } from "@colyseus/sdk";
import { VOICE_ICE_SERVERS, type VoiceSignalKind, type VoiceView } from "@talesreach/shared";
import { audio } from "../audio";

interface Host {
  toast(text: string): void;
  /** Open the usual report form for this player (the "voice" reason is offered there). */
  report(pid: string, name: string): void;
  myPid(): string;
}

const CONSENT_KEY = "talesreach.voiceConsent";
const MUTE_KEY = "talesreach.voiceMuted";
const REFUSALS: Record<string, string> = {
  "voice adults only": "Voice chat is for adult accounts only.",
  "voice off": "Voice chat is switched off right now.",
  "voice barred": "Your account can't use voice chat. You can still type.",
  "not in voice": "They're not in voice.",
};

interface Peer {
  pc: RTCPeerConnection;
  el: HTMLAudioElement;
  level: number;
  analyser: AnalyserNode | null;
}

const load = (k: string): string[] => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "[]") as string[];
  } catch {
    return [];
  }
};

/**
 * Task 5.4: opt-in party voice chat for adults. Push-to-talk (hold 🎙 or V). Voice goes straight
 * between party members' devices; the server only passes the set-up notes. Every member can be
 * muted on this device, blocked or reported from here.
 */
export class VoiceChat {
  /** Shown inside the party box (SocialUI re-attaches it whenever the party changes). */
  readonly box: HTMLElement;
  private view: VoiceView = { allowed: false, on: false, members: [] };
  private mic: MediaStream | null = null;
  private readonly peers = new Map<string, Peer>();
  private readonly muted = new Set<string>(load(MUTE_KEY));
  private talking = false;
  private ctx: AudioContext | null = null;
  private meterTimer = 0;

  constructor(
    private readonly room: Room,
    private readonly host: Host,
  ) {
    this.box = document.createElement("div");
    this.box.className = "voice-box";
    room.onMessage("voice", (v: VoiceView) => void this.update(v));
    room.onMessage("voiceSignal", (m: { from: string; kind: VoiceSignalKind; data: string }) => void this.signal(m).catch(() => undefined));
    room.onMessage("rejected", (m: { reason: string }) => {
      const t = REFUSALS[m.reason];
      if (t) host.toast(t);
    });
    this.box.addEventListener("click", (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
      if (!el) return;
      const act = el.dataset.act;
      const pid = el.dataset.pid ?? "";
      if (act === "join") void this.join();
      else if (act === "leave") this.leave();
      else if (act === "mute") this.toggleMute(pid);
      else if (act === "report") host.report(pid, el.dataset.name ?? "");
    });
    // Push-to-talk: hold the button (touch or mouse) or the V key.
    const down = (e: Event) => {
      if ((e.target as HTMLElement).closest?.('[data-act="talk"]')) {
        e.preventDefault();
        this.setTalking(true);
      }
    };
    this.box.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", () => this.setTalking(false));
    window.addEventListener("pointercancel", () => this.setTalking(false));
    document.addEventListener("keydown", (e) => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
      if ((e.key === "v" || e.key === "V") && !e.repeat) this.setTalking(true);
    });
    document.addEventListener("keyup", (e) => {
      if (e.key === "v" || e.key === "V") this.setTalking(false);
    });
    window.addEventListener("pagehide", () => this.stopAll());
  }

  private async update(v: VoiceView) {
    this.view = v;
    if (!v.on) this.stopAll();
    else {
      const others = v.members.filter((m) => m.on && m.pid !== this.host.myPid());
      for (const [pid] of this.peers) if (!others.some((m) => m.pid === pid)) this.closePeer(pid);
      // The member with the smaller id starts each connection, so two never cross.
      for (const m of others) if (!this.peers.has(m.pid) && this.host.myPid() < m.pid) await this.call(m.pid);
    }
    this.render();
  }

  private render() {
    const v = this.view;
    if (!v.allowed || v.members.length < 2) {
      this.box.innerHTML = "";
      return;
    }
    if (!v.on) {
      this.box.innerHTML = `<button type="button" class="btn small" data-act="join">🎙 Join voice</button>`;
      return;
    }
    const me = this.host.myPid();
    const rows = v.members
      .filter((m) => m.pid !== me)
      .map((m) => {
        const muted = this.muted.has(m.pid);
        return `<li data-pid="${m.pid}" class="${m.on ? "on" : "off"}"><span class="spk">${m.on ? (muted ? "🔇" : "🔈") : "·"}</span> ${esc(m.name)}
          ${m.on ? `<button type="button" class="mini" data-act="mute" data-pid="${m.pid}" aria-label="${muted ? "Unmute" : "Mute"} ${esc(m.name)}">${muted ? "Unmute" : "Mute"}</button>` : ""}
          <button type="button" class="mini" data-act="report" data-pid="${m.pid}" data-name="${esc(m.name)}" aria-label="Report ${esc(m.name)}">⚑</button></li>`;
      })
      .join("");
    this.box.innerHTML = `<ul class="voice-list">${rows}</ul>
      <div class="voice-row"><button type="button" class="btn talk ${this.talking ? "live" : ""}" data-act="talk" aria-label="Hold to talk (V)">🎙 Hold to talk</button>
      <button type="button" class="btn small" data-act="leave">Leave voice</button></div>`;
  }

  private async join() {
    if (!localStorage.getItem(CONSENT_KEY) && !(await this.consent())) return;
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      this.host.toast("Couldn't use the microphone. Check the browser's permission.");
      return;
    }
    for (const t of this.mic.getAudioTracks()) t.enabled = false; // push-to-talk: silent until held
    audio.play("open", { volume: 0.5 });
    this.room.send("voiceJoin", {});
  }

  private consent(): Promise<boolean> {
    return new Promise((resolve) => {
      const d = document.createElement("div");
      d.className = "overlay voice-consent";
      d.innerHTML = `<div class="panel"><h2>🎙 Party voice</h2>
        <ul><li>Only your party hears you, and only while you hold 🎙 (or V).</li>
        <li>Your voice goes straight to their devices — like any call, that means they could learn your internet address.</li>
        <li>Be kind. Mute anyone with one tap, block them, or report with ⚑. Bad behaviour can lose voice for good.</li>
        <li>Never share personal details.</li></ul>
        <div class="row"><button type="button" class="btn" data-a="yes">I understand — join</button><button type="button" class="btn" data-a="no">Not now</button></div></div>`;
      document.getElementById("ui")?.append(d);
      d.addEventListener("click", (e) => {
        const a = (e.target as HTMLElement).closest<HTMLElement>("[data-a]")?.dataset.a;
        if (!a) return;
        d.remove();
        if (a === "yes") localStorage.setItem(CONSENT_KEY, "1");
        resolve(a === "yes");
      });
    });
  }

  private leave() {
    this.room.send("voiceLeave", {});
    this.stopAll();
    audio.play("close", { volume: 0.5 });
  }

  private setTalking(on: boolean) {
    if (on === this.talking || !this.mic || !this.view.on) return;
    this.talking = on;
    for (const t of this.mic.getAudioTracks()) t.enabled = on;
    const btn = this.box.querySelector<HTMLElement>('[data-act="talk"]');
    btn?.classList.toggle("live", on);
    if (on) btn?.animate([{ transform: "scale(0.94)" }, { transform: "scale(1)" }], { duration: 120 });
  }

  private toggleMute(pid: string) {
    if (this.muted.has(pid)) this.muted.delete(pid);
    else this.muted.add(pid);
    try {
      localStorage.setItem(MUTE_KEY, JSON.stringify([...this.muted]));
    } catch {
      /* private mode */
    }
    const p = this.peers.get(pid);
    if (p) p.el.muted = this.muted.has(pid);
    this.render();
  }

  private peer(pid: string): Peer {
    let p = this.peers.get(pid);
    if (p) return p;
    const pc = new RTCPeerConnection({ iceServers: VOICE_ICE_SERVERS });
    const el = new Audio();
    el.autoplay = true;
    el.muted = this.muted.has(pid);
    p = { pc, el, level: 0, analyser: null };
    this.peers.set(pid, p);
    for (const t of this.mic?.getAudioTracks() ?? []) pc.addTrack(t, this.mic!);
    pc.onicecandidate = (e) => {
      if (e.candidate) this.room.send("voiceSignal", { to: pid, kind: "ice", data: JSON.stringify(e.candidate).slice(0, 7900) });
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0] ?? new MediaStream([e.track]);
      el.srcObject = stream;
      void el.play().catch(() => undefined);
      this.meter(pid, stream);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") this.closePeer(pid);
    };
    return p;
  }

  private async call(pid: string) {
    const { pc } = this.peer(pid);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.room.send("voiceSignal", { to: pid, kind: "offer", data: JSON.stringify(offer) });
  }

  private async signal(m: { from: string; kind: VoiceSignalKind; data: string }) {
    if (!this.view.on || !this.view.members.some((x) => x.pid === m.from && x.on)) return;
    const data = JSON.parse(m.data) as RTCSessionDescriptionInit & RTCIceCandidateInit;
    if (m.kind === "offer") {
      const { pc } = this.peer(m.from);
      await pc.setRemoteDescription(data);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.room.send("voiceSignal", { to: m.from, kind: "answer", data: JSON.stringify(answer) });
    } else if (m.kind === "answer") {
      await this.peers.get(m.from)?.pc.setRemoteDescription(data);
    } else {
      await this.peers.get(m.from)?.pc.addIceCandidate(data).catch(() => undefined);
    }
  }

  /** Light up a member's name while they speak. */
  private meter(pid: string, stream: MediaStream) {
    try {
      this.ctx ??= new AudioContext();
      const src = this.ctx.createMediaStreamSource(stream);
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const p = this.peers.get(pid);
      if (p) p.analyser = analyser;
    } catch {
      return;
    }
    if (this.meterTimer) return;
    const buf = new Uint8Array(128);
    this.meterTimer = window.setInterval(() => {
      for (const [id, p] of this.peers) {
        if (!p.analyser) continue;
        p.analyser.getByteTimeDomainData(buf);
        let peak = 0;
        for (const b of buf) peak = Math.max(peak, Math.abs(b - 128));
        const speaking = peak > 10 && !p.el.muted;
        this.box.querySelector(`li[data-pid="${id}"]`)?.classList.toggle("speaking", speaking);
      }
    }, 150);
  }

  private closePeer(pid: string) {
    const p = this.peers.get(pid);
    if (!p) return;
    p.pc.close();
    p.el.srcObject = null;
    this.peers.delete(pid);
  }

  private stopAll() {
    for (const pid of [...this.peers.keys()]) this.closePeer(pid);
    for (const t of this.mic?.getTracks() ?? []) t.stop();
    this.mic = null;
    this.talking = false;
    if (this.meterTimer) clearInterval(this.meterTimer);
    this.meterTimer = 0;
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
