import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { Look } from "../App.tsx";
import { friendly } from "../lib/errors.ts";
import { set } from "../lib/store.ts";
import type { Chapter, SceneHandle } from "../scene/scene.ts";

export interface PageProps {
  look: Look;
  scene: React.RefObject<SceneHandle | null>;
  ready: boolean;
  /** What follows the page's name in the link, such as an address. */
  param?: string;
}

interface Shell extends Pick<PageProps, "look" | "ready"> {
  title: string;
  lead: ReactNode;
  /** Where the camera rests while this page is open. */
  view: [Chapter, number];
  children: ReactNode;
}
export function Page({ title, lead, view, look, ready, children }: Shell) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    set({ error: undefined });
    heading.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => void (ready && look(...view)), [ready]);
  return (
    <main className="console page">
      <header>
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        <p>{lead}</p>
      </header>
      {children}
    </main>
  );
}

export interface Loaded<T> {
  value?: T;
  error?: string;
  loading: boolean;
  again(): void;
}
/** Loads something when `deps` change, and every `every` milliseconds after. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], every?: number): Loaded<T> {
  const [state, setState] = useState<{ value?: T; error?: string; loading: boolean }>({ loading: true });
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => setTurn((n) => n + 1), []);
  useEffect(() => {
    let current = true;
    setState((s) => ({ ...s, loading: true }));
    load().then(
      (value) => current && setState({ value, loading: false }),
      (e: unknown) => {
        console.warn(e);
        // What was read before stays on the page, next to the reason.
        if (current) setState((s) => ({ value: s.value, error: friendly(e), loading: false }));
      },
    );
    return () => void (current = false);
  }, [...deps, turn]);
  useEffect(() => {
    if (!every) return;
    const t = setInterval(() => document.hidden || again(), every);
    return () => clearInterval(t);
  }, [every]);
  return { ...state, again };
}

/** A few options in a row, exactly one of them chosen. */
export function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [NoInfer<T>, string])[]; value: T; onChange(v: NoInfer<T>): void }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" className="tab" aria-pressed={v === value} onClick={() => onChange(v)}>{name}</button>
      ))}
    </div>
  );
}

export function Copy({ text, children = "Copy" }: { text: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button" className="btn line small"
      onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}
    >
      {copied ? "Copied" : children}
    </button>
  );
}
