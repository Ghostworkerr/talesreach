import type { GpuHints } from "./prefs";

/** What this device's graphics can do (for Auto-detect): WebGL 2 and the graphics chip's name. */
export function detectGpu(): GpuHints {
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
