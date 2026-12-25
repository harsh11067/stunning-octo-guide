import { useEffect, useState } from "react";
import { lookAtWallet } from "../lib/account.ts";
import { short } from "../lib/config.ts";
import { useStore } from "../lib/store.ts";
import type { WalletView } from "../lib/wallet.ts";
import { Id } from "./ui.tsx";

/** What the wallet reports, asked again every three seconds. */
function useWallet(): WalletView | undefined {
  const [view, setView] = useState<WalletView>();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let gone = false;
    const tick = async () => {
      const v = document.hidden ? undefined : await lookAtWallet().catch((): WalletView => ({ state: "missing" }));
      if (gone) return;
      if (v) setView(v);
      timer = setTimeout(tick, 3_000);
    };
    void tick();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, []);
  return view;
}

function describe(v: WalletView | undefined, address: string): [ok: boolean, text: string] {
  if (!v) return [true, "Checking your wallet"];
  if (v.state === "ready") return v.address === address ? [true, "Wallet connected, on Testnet"] : [false, `Your wallet is now on another account, ${short(v.address)}.`];
  if (v.state === "network") return [false, `Your wallet is on ${v.network}. Switch it to Test Net.`];
  if (v.state === "closed") return [false, "Your wallet is locked, on another account, or no longer connected to this site."];
  return [false, "Your wallet isn't answering in this browser."];
}

export function WalletLine({ address, onDisconnect, onSwitch }: { address: string; onDisconnect?(): void; onSwitch?(): void }) {
  const { busy } = useStore();
  const view = useWallet();
  const [ok, text] = describe(view, address);
  const other = view?.state === "ready" && view.address !== address;
  return (
    <div className="wallet" data-testid="wallet" data-state={other ? "other" : view?.state}>
      <Id id={address} full />
      <p className={ok ? "small" : "note bad"} role="status">{text}</p>
      {(onDisconnect || onSwitch) && (
        <div className="row">
          {onSwitch && other && <button type="button" className="link small" disabled={!!busy} onClick={onSwitch}>Use that account</button>}
          {onSwitch && view?.state === "closed" && <button type="button" className="link small" disabled={!!busy} onClick={onSwitch}>Connect again</button>}
          {onDisconnect && <button type="button" className="link small" disabled={!!busy} onClick={onDisconnect}>Disconnect</button>}
        </div>
      )}
    </div>
  );
}
