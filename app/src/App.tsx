import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { type Chapter, type SceneHandle, mountScene } from "./scene/scene.ts";
import { Story } from "./story/Story.tsx";
import { SAMPLE } from "./story/strkey.ts";

// Everything that needs the Stellar SDK loads on demand.
const Console = lazy(() => import("./console/Console.tsx"));
const Proof = lazy(() => import("./console/Proof.tsx"));

const NAV: [string, Chapter, string][] = [
  ["Address", "address", "address"],
  ["Plan", "stellar", "plan"],
  ["Phases", "phases", "phases"],
  ["Canary", "canary", "canary"],
  ["Limits", "limits", "limits"],
  ["Ceremony", "ceremony", "ceremony"],
];

const usePage = () => {
  const read = () => (location.hash === "#/account" ? "account" : location.hash === "#/proof" ? "proof" : "story");
  const [page, setPage] = useState(read);
  useEffect(() => {
    const on = () => setPage(read());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return page;
};

/** Where the camera should be: a chapter, and how far into it (0 to 1). */
export type Look = (chapter: Chapter, part?: number) => void;

export function App() {
  const page = usePage();
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const scene = useRef<SceneHandle | null>(null);
  const storyAt = useRef(0);
  const [chapter, setChapter] = useState<Chapter>("hero");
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
      onChapter: (c) => alive && setChapter(c),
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
          {page === "account" ? <Console look={look} scene={scene} ready={status !== "loading"} /> : <Proof look={look} ready={status !== "loading"} />}
        </Suspense>
      )}
      <header className="top">
        <a href="#top" className="brand" onClick={goTo("top")}>
          <svg width="24" height="30" viewBox="0 0 24 30" aria-hidden="true">
            <path d="M12 0 14.6 12.2 24 15 14.6 17.8 12 30 9.4 17.8 0 15 9.4 12.2Z" fill="#d9caff" />
          </svg>
          QuantaSwitch
        </a>
        <nav className="nav" aria-label="Main">
          {NAV.map(([name, ch, id]) => (
            <a key={id} href={`#${id}`} onClick={goTo(id)} aria-current={story && chapter === ch}>
              {name}
            </a>
          ))}
          <a href="#/proof" aria-current={page === "proof"}>Proof</a>
          <a href="#/account" className="cta" aria-current={page === "account"}>My account</a>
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
