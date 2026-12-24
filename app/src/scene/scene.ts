/**
 * The 3D scene comes from the supplied design as a built bundle (three.js and
 * GSAP inside). It scroll-drives the camera, so the app moves it by scrolling.
 */
import shots from "./shots.json";

export type Chapter = "hero" | "address" | "race" | "stellar" | "phases" | "canary" | "limits" | "ceremony" | "end";

export interface SceneHandle {
  glyphs(text: string, asHex: boolean): void;
  trip(): void;
  reset(): void;
  /** Days a session lasts and its cap, from 0 to 1. */
  session(days: number, cap: number): void;
  toPhase(i: number): void;
  toStep(i: number): void;
  destroy(): void;
}

interface MountOptions {
  canvas: HTMLCanvasElement;
  root: HTMLElement;
  scroller: HTMLElement;
  sample: string;
  reduced: boolean;
  assets: Record<string, string>;
  meta: unknown;
  onChapter(c: Chapter): void;
  onStep(i: number): void;
  onPhase(i: number): void;
  onProgress(p: number): void;
  onReady(): void;
}
declare global {
  interface Window {
    QuantaScene?: { mount(o: MountOptions): Promise<SceneHandle> };
  }
}

const PLATES = ["address", "canary", "castle", "cere0", "cere1", "crystal", "end", "hero", "lamps0", "lamps1", "p0", "p1", "p2", "p3", "plan"];
const MAPS = ["env", "g_address", "g_canary", "g_castle", "g_cere0", "g_end", "g_hero", "g_lamps0", "g_p0", "g_p1", "g_p2", "g_p3", "g_plan", "st_d", "st_n", "w2_cere", "w2_lamps", "w_cere", "w_lamps"];
const names = [...PLATES.flatMap((p) => [p, `${p}_m`]), ...MAPS];
const assets = { ...Object.fromEntries(names.map((n) => [n, `/scene/${n}.webp`])), stones: "/scene/stones.json" };

let script: Promise<void> | undefined;
const loadScript = () =>
  (script ??= new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "/scene/quanta-scene.js";
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("the scene script did not load"));
    document.head.append(el);
  }));

export async function mountScene(o: Omit<MountOptions, "assets" | "meta" | "reduced">): Promise<SceneHandle> {
  // The scene draws the address in this face, once, on a canvas.
  await Promise.all([loadScript(), document.fonts.load('500 78px "JetBrains Mono"').catch(() => [])]);
  if (!window.QuantaScene) throw new Error("the scene script did not start");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  return window.QuantaScene.mount({ ...o, assets, meta: shots, reduced });
}
