# Connecting a wallet

The app connects to **Freighter, which has been called Varial since October 2026**. It is the same extension from the Stellar Development Foundation, at the same Chrome Web Store address. The app uses their package `@stellar/freighter-api`.

The app asks the wallet for three things: your address, the network, and a signature for each transaction that you approve. It never asks for a private key or a recovery phrase. If any page does, close it.

## Test it by hand in Chrome

Use a wallet that holds no real money. A separate Chrome profile is best.

**Prepare**

1. Install the wallet: <https://chromewebstore.google.com/detail/bcacfldlkkdogcmkkibnjlakofdplcbk>
2. Open it and create a wallet or unlock yours. Write its recovery phrase on paper only.
3. In a terminal, in this folder:
   ```bash
   npm ci          # only the first time
   npm run app
   ```
4. In Chrome, open <http://localhost:5173/#/account>. Reload the page if it was open before you installed the wallet.

**Try each case**

| # | Do this | You should see |
|---|---|---|
| 1 | Leave the wallet on Main Net. Press **Connect wallet** | "Your wallet is on Mainnet…" No window opens |
| 2 | In the wallet: account name at the top → Settings → Network → **Test Net**. Press **Connect wallet**, then **Cancel** in the wallet's window | "You closed the wallet's window or said no…" |
| 3 | In the wallet: Settings → **Lock Varial**. Press **Connect wallet** | The wallet asks for its password, then for permission. Press **Connect** |
| 4 | Compare the address on the page with the one in the wallet | They are the same, and the page says "Wallet connected, on Testnet" |
| 5 | If the page says "This account isn't on testnet yet", press **Get test XLM** | "It holds 10,000 XLM" |
| 6 | Lock the wallet, or switch it to Main Net, and wait three seconds | The page says so by itself |
| 7 | Unlock it, back on Test Net. Press **Continue to Genesis** and follow the steps up to **Move everything** | The wallet shows each transaction |
| 8 | Press **Cancel** in the wallet | "You didn't approve this in your wallet, so it wasn't sent." |
| 9 | Press **Move everything** again and confirm each transaction | Your new account opens with the XLM in it. The **Activity** tab links to the transactions |
| 10 | In a browser without the wallet, such as a new Chrome profile, press **Connect wallet** | "No wallet was found in this browser…" |

**Disconnect** makes the page forget the address. To take back the permission too, use the connected apps button in the wallet.

`npm run app:test -- wallet` does the same by itself: see [TESTING.md](./TESTING.md#the-real-wallet-extension).

## What the code does

`app/src/lib/wallet.ts` holds all of it.

- The network is compared by its passphrase, before asking for permission, after it, and before every signature.
- A signature is requested only while the wallet is on the account that was connected.
- The SDK refuses a signed transaction whose hash differs from the one it asked for.
- The wallet grants permission per account and per network, and doesn't tell a page why it gives no address. That is why one message covers "locked, on another account, or no longer connected".
- `@stellar/freighter-api` is marked as deprecated in favour of `@stellar/varial-sdk`. It still gets fixes and works with the current extension.
