import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { type Chapter, type SceneHandle, mountScene } from "./scene/scene.ts";
import { Story } from "./story/Story.tsx";
import { SAMPLE } from "./story/strkey.ts";

// Everything that needs the Stellar SDK loads on demand.
const Console = lazy(() => import("./console/Console.tsx"));
const PAGES = {
  radar: ["Radar", lazy(() => import("./pages/Radar.tsx"))],
  canary: ["Canary", lazy(() => import("./pages/Canary.tsx"))],
  rescue: ["Rescue", lazy(() => import("./pages/Rescue.tsx"))],
  lifeboat: ["Lifeboat", lazy(() => import("./pages/Lifeboat.tsx"))],
  lab: ["Lab", lazy(() => import("./pages/Lab.tsx"))],
  shield: ["Shield", lazy(() => import("./pages/Shield.tsx"))],
  releases: ["Releases", lazy(() => import("./pages/Releases.tsx"))],
  recovery: ["Recovery", lazy(() => import("./pages/Recovery.tsx"))],
  network: ["Network", lazy(() => import("./pages/Network.tsx"))],
  learn: ["Learn", lazy(() => import("./pages/Learn.tsx"))],
  build: ["Build", lazy(() => import("./pages/Build.tsx"))],
  proof: ["Proof", lazy(() => import("./pages/Proof.tsx"))],
} as const;
const NotFound = lazy(() => import("./pages/NotFound.tsx"));
const TITLE = document.title;

interface Route {
  page: string;
  /** `#/radar/GABC…` has one. */
  param?: string;
}
/** `#/name/param` is a page. Everything else belongs to the front page. */
const readRoute = (): Route => {
  const [, page = "", param] = /^#\/([^/]*)(?:\/(.*))?$/.exec(location.hash) ?? [];
  return { page: page || "story", param: param ? decodeURIComponent(param) : undefined };
};
const useRoute = (): Route => {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const on = () => setRoute(readRoute());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
};

/** Where the camera should be: a chapter, and how far into it (0 to 1). */
export type Look = (chapter: Chapter, part?: number) => void;

export function App() {
  const { page, param } = useRoute();
  const [menu, setMenu] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const scene = useRef<SceneHandle | null>(null);
  const storyAt = useRef(0);
  const [phase, setPhase] = useState(0);
  const [step, setStep] = useState(0);
  const [load, setLoad] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "flat">("loading");

  useEffect(() => {
    let alive = true;
    mountScene({
      canvas: canvas.current!,
      root: root.current!,
      scroller: scroller.current!,
      sample: SAMPLE,
      onChapter: () => {},
      onPhase: (i) => alive && setPhase(i),
      onStep: (i) => alive && setStep(i),
      onProgress: (p) => alive && setLoad(Math.round(p * 100)),
      onReady: () => alive && setStatus("ready"),
    }).then(
      (s) => {
        if (alive) scene.current = s;
        else s.destroy();
      },
      (e: unknown) => {
        // Without WebGL the page still works, over a still picture.
        console.error("3D scene did not start:", e);
        if (alive) setStatus("flat");
      },
    );
    return () => {
      alive = false;
      scene.current?.destroy();
      scene.current = null;
    };
  }, []);

  const look: Look = (c, part = 0) => {
    const box = scroller.current;
    const el = box?.querySelector<HTMLElement>(`[data-ch="${c}"]`);
    if (box && el) box.scrollTop = el.offsetTop + (el.offsetHeight - box.clientHeight) * part + 1;
  };

  // The console moves the camera by scrolling the story behind it, so the
  // reader's own place in the story is kept and put back.
  useEffect(() => {
    const box = scroller.current;
    if (page === "story" || !box) return;
    storyAt.current = box.scrollTop;
    return () => void (box.scrollTop = storyAt.current);
  }, [page === "story"]);

  const known = Object.hasOwn(PAGES, page) ? PAGES[page as keyof typeof PAGES] : undefined;
  useEffect(() => {
    setMenu(false);
    const name = known?.[0] ?? (page === "account" ? "My account" : page === "story" ? "" : "Not found");
    document.title = name ? `${name} · QuantaSwitch` : TITLE;
  }, [page]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [menu]);
  // A link such as /#canary opens the front page at that chapter.
  useEffect(() => {
    const id = /^#([a-z]+)$/.exec(location.hash)?.[1];
    const el = id && scroller.current?.querySelector<HTMLElement>(`#${id}`);
    if (el) scroller.current!.scrollTo({ top: id === "top" ? 0 : el.offsetTop + 1, behavior: "instant" });
  }, []);

  const goTo = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    if (page !== "story") {
      // Leave first, then scroll once the story is visible again.
      history.pushState(null, "", location.pathname);
      dispatchEvent(new HashChangeEvent("hashchange"));
    }
    requestAnimationFrame(() => {
      const box = scroller.current;
      const el = box?.querySelector<HTMLElement>(`#${id}`);
      if (box && el) box.scrollTo({ top: id === "top" ? 0 : el.offsetTop + 1 });
    });
  };

  const story = page === "story";
  const Page = known?.[1] ?? NotFound;
  return (
    <div ref={root} className={status === "flat" ? "root flat" : "root"}>
      <canvas ref={canvas} className="scene" aria-hidden="true" />
      <div ref={scroller} className={story ? "scroll" : "scroll behind"} inert={!story}>
        <Story scene={scene} phase={phase} setPhase={setPhase} step={step} setStep={setStep} goTo={goTo} />
      </div>
      {!story && (
        <Suspense
          fallback={
            <main className="console">
              <div className="panel" role="status">Opening…</div>
            </main>
          }
        >
          {page === "account" ? <Console look={look} scene={scene} ready={status !== "loading"} /> : <Page key={page} look={look} scene={scene} ready={status !== "loading"} param={param} />}
        </Suspense>
      )}
      <header className="top">
        <a href="#top" className="brand" onClick={goTo("top")}>
          <svg width="24" height="30" viewBox="0 0 24 30" aria-hidden="true">
            <path d="M12 0 14.6 12.2 24 15 14.6 17.8 12 30 9.4 17.8 0 15 9.4 12.2Z" fill="#d9caff" />
          </svg>
          QuantaSwitch
        </a>
        <button type="button" className="menu" aria-expanded={menu} aria-controls="nav" onClick={() => setMenu(!menu)}>{menu ? "Close" : "Menu"}</button>
        <nav id="nav" className={menu ? "nav open" : "nav"} aria-label="Main" onClick={() => setMenu(false)}>
          {Object.entries(PAGES).map(([id, [name]]) => (
            <a key={id} href={`#/${id}`} aria-current={page === id ? "page" : undefined}>{name}</a>
          ))}
          <a href="#/account" className="cta" aria-current={page === "account" ? "page" : undefined}>My account</a>
        </nav>
      </header>
      {status === "loading" && story && (
        <div role="status" className="loading">
          <span>Lighting the observatory, {load}%</span>
          <i aria-hidden="true"><i style={{ width: `${load}%` }} /></i>
        </div>
      )}
    </div>
  );
}
