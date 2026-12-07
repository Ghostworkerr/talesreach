/**
 * Trailer clips (dev-only galleries): `&record=5` records the page's canvas for that many seconds
 * once the scene is ready, and leaves the WebM in `window.__clip` (base64) for tools/art/trailer.mjs.
 */
export function maybeRecord(canvas: () => HTMLCanvasElement | null) {
  const seconds = Number(new URLSearchParams(location.search).get("record"));
  if (!seconds) return;
  const w = window as unknown as { __galleryReady?: boolean; __clip?: string; __clipError?: string };
  const start = () => {
    const c = canvas();
    if (!w.__galleryReady || !c) return void setTimeout(start, 100);
    const types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const rec = new MediaRecorder(c.captureStream(30), { mimeType, videoBitsPerSecond: 1_400_000 });
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    rec.onstop = () => {
      const r = new FileReader();
      r.onload = () => (w.__clip = String(r.result).split(",")[1] ?? "");
      r.onerror = () => (w.__clipError = "read failed");
      r.readAsDataURL(new Blob(parts, { type: "video/webm" }));
    };
    rec.start(500);
    setTimeout(() => rec.stop(), seconds * 1000);
  };
  start();
}
