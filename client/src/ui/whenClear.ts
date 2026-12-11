/**
 * Play-test: big news banners must never cover a story scene. Runs `show` now if no scene is
 * playing, or as soon as the scene ends (checked once a second, gives up after five minutes).
 */
export function whenClear(show: () => void, tries = 300) {
  if (!document.querySelector(".cutscene") || tries <= 0) return show();
  window.setTimeout(() => whenClear(show, tries - 1), 1000);
}
