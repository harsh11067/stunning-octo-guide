# QuantaSwitch web app

```bash
npm run app           # from the repository root: development server
npm run app:build     # static files in app/dist
npm run app:test      # browser tests; `chain` and `live` send testnet transactions
```

| Folder | What is in it |
|---|---|
| `src/story` | The front page. Loads neither the Stellar SDK nor any key code |
| `src/console` | The ceremony and the account |
| `src/pages` | Radar, Canary, Rescue, Lifeboat, Releases, Recovery, Network, Learn, Build and Proof. Each loads on its own |
| `src/snippets` | The code on the Build page. Type-checked with the app, and `npx tsx` runs it |
| `src/lib` | `net.ts`, `account.ts`, `canary.ts`, `recovery.ts` and `activity.ts` talk to the network |
| `src/lib/vault.ts` | Keys at rest: AES-256-GCM, opened by a passkey (PRF) or a password (scrypt) |
| `src/scene` | Connects the page to the 3D scene |
| `public/scene` | The scene: a built bundle and its images |

`VITE_RPC_URL` and `VITE_HORIZON_URL` choose other endpoints at build time. The build writes a Content-Security-Policy that allows only those hosts and Friendbot.

## The 3D scene

`public/scene/quanta-scene.js` is included as a built bundle from the project's design file, without separate source. It contains [three.js](https://threejs.org) (MIT) and [GSAP](https://gsap.com) ([standard license](https://gsap.com/standard-license), which is free but not open source). The repository's Apache-2.0 license doesn't cover those two. The fonts are Figtree, Bodoni Moda and JetBrains Mono (SIL Open Font License).
