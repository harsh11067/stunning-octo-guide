# The Replay Lab

Every large theft of recent years is a program that can be run again. The lab does that on testnet: the same attack against two accounts, once without the shield and once with it. Each account holds 1,000 test XLM.

```bash
npm run lab                 # all twelve, about four minutes
npm run lab -- coincheck    # only one
```

Two of them need the verifier, which is built with Rust. Without Rust the lab skips those two.

Or open the **Lab** page of the app and run one in your browser.

## What this shows, and what it doesn't

- It replays the **mechanics** of an attack: who holds which key, what they sign, which rule meets it. It says nothing about the amounts, the insiders or the months of preparation.
- "Without the shield" is an ordinary Stellar account where that fits the story. In the other cases it is **our own account with the shield off**. Each replay says which.
- These accounts have a **fast clock**: a day lasts seconds. The rules are the same.
- We know the incidents from public reports, linked below. Reports differ, and some causes are disputed.
- **We chose the attacks and wrote both sides.** An independent attacker would try something else.
- The quantum computer is simulated: the thief is given the key.

## The runs

<!-- lab:start -->
Run of 2026-12-26 09:36 UTC. ✅ happened on chain, ❌ was refused on chain, 💬 isn't a transaction.

<a id="coincheck"></a>
### Coincheck, 2018-01

**Reported loss:** $530 million. All NEM of an exchange lay in one hot wallet with a single key. Whoever had the key had everything. ([Fortune](https://fortune.com/2018/01/31/coincheck-hack-how/), [Cointelegraph](https://cointelegraph.com/news/coincheck-stolen-534-mln-nem-were-stored-on-low-security-hot-wallet))

**The replay.** The thief has the Ed25519 key. Nobody watches the account.

**An ordinary Stellar account, with one key: 1,000 of 1,000 XLM stolen.** Account [`GDWXXU4C7A27ZF4DFGFJXAU2CNMDBNFEXVE4KXCFQCDQRBPIQOYOLOJ5`](https://stellar.expert/explorer/testnet/account/GDWXXU4C7A27ZF4DFGFJXAU2CNMDBNFEXVE4KXCFQCDQRBPIQOYOLOJ5)

1. ✅ The thief has the key, and pays themself everything ([`6791801b…`](https://stellar.expert/explorer/testnet/tx/6791801bee518af2ce7931f8c08f43d36ac3fbdba3d94e4400fdfb08e4a27454))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CBN5MPKAZP6VELKL7YZKFIG7ZXWYVOM375UBIHGWS4DPY6EM2VT7NVTD`](https://stellar.expert/explorer/testnet/contract/CBN5MPKAZP6VELKL7YZKFIG7ZXWYVOM375UBIHGWS4DPY6EM2VT7NVTD)

1. ❌ `NewDestination` The thief has the Ed25519 key, and pays themself a single XLM ([`cf3dcd11…`](https://stellar.expert/explorer/testnet/tx/cf3dcd11cc38ea49bf3458eb6dcebed69d8c21c75481e555a1e05bee3253679d))
2. ✅ So they queue 900 XLM ([`97f9f344…`](https://stellar.expert/explorer/testnet/tx/97f9f344c80270004f825bcaf5945d2180b52c5abf99bdda380a97292f07e5a9))
3. ❌ `NotConfirmed` Three days pass and nobody has looked. It still can't leave without a second key ([`2deade60…`](https://stellar.expert/explorer/testnet/tx/2deade60d5ee52eabde9c7f892d30a460c63f7064b086a24f84a862fc8e877f8))

**What stops it.** The Ed25519 key alone reaches no new address, at once or later.

**What it doesn't solve.** Whoever steals both keys can pay a new address after a public day, unless someone calls it off.

<a id="binance"></a>
### Binance, 2026-10

**Reported loss:** $6.3 billion. Attackers got into the internal service that signs withdrawals, and it signed theirs. Most of the money left within about 20 minutes. ([Al Jazeera](https://aljazeera.com/news/2026/10/30/binance-says-6-3bn-stolen-in-biggest-crypto-heist-in-history-what-we-know), [TRM Labs](https://www.trmlabs.com/resources/blog/north-korea-steals-usd-6-36-billion-from-binance-in-the-largest-hack-in-history))

**The replay.** The service holds the Ed25519 key and signs whatever it is told. The thief is also a customer who has been paid before.

**The same account with its shield off: 100 of 1,000 XLM stolen.** Account [`CAHCJ5TPMVCBRI33MUZVGQR6UWBGETH6GVTF4H2GEYDW4R67626GN2BO`](https://stellar.expert/explorer/testnet/contract/CAHCJ5TPMVCBRI33MUZVGQR6UWBGETH6GVTF4H2GEYDW4R67626GN2BO)

1. ✅ The signing service signs withdrawal 1 of 20 XLM ([`8736018d…`](https://stellar.expert/explorer/testnet/tx/8736018d8a6e38bfcea006bc485a94fb3ba5f2355077df40c335fcac0034cab0))
2. ✅ The signing service signs withdrawal 2 of 20 XLM ([`ba8ab914…`](https://stellar.expert/explorer/testnet/tx/ba8ab914e2da9f16f65733c81292a08791805f92a691788ff5a231327a11b7bd))
3. ✅ The signing service signs withdrawal 3 of 20 XLM ([`94ff2785…`](https://stellar.expert/explorer/testnet/tx/94ff2785b40c3a85bae9241a11288355a326ed6a4ddf4b494eb982fb8629b52c))
4. ✅ The signing service signs withdrawal 4 of 20 XLM ([`c3980bc8…`](https://stellar.expert/explorer/testnet/tx/c3980bc8b12321afe5c9b5b11f18065764b70364fccb5746bf7b5743140585c5))
5. ✅ The signing service signs withdrawal 5 of 20 XLM ([`28c546fa…`](https://stellar.expert/explorer/testnet/tx/28c546fa486db39fd9b7558d2045d149ee2efd8d4ee75b7f12e8db4dde23f880))
6. ❌ `UseQueue` Withdrawal 6 exceeds what may leave in a day ([`34b960a5…`](https://stellar.expert/explorer/testnet/tx/34b960a547ae04c47047ec6e69324c83cc05678e0aab06b12b0a766e94bf122b))

**With the shield: 40 of 1,000 XLM stolen.** Account [`CBPBVRLP7WSVNAGQ74ZTBSOTKKFPY3CDMZSVFRUFHH54H5UZTIJLP5ZL`](https://stellar.expert/explorer/testnet/contract/CBPBVRLP7WSVNAGQ74ZTBSOTKKFPY3CDMZSVFRUFHH54H5UZTIJLP5ZL)

1. ✅ Long before the attack, the thief is an ordinary customer: the owner approves a first payment of 1 XLM ([`ef09bbc3…`](https://stellar.expert/explorer/testnet/tx/ef09bbc34fd17b86ffdd6cb9f3dbba61d939d1b253ed7a841de969bd62081c6c))
2. ✅ After its public day it is paid, and the address is known ([`e9c2e268…`](https://stellar.expert/explorer/testnet/tx/e9c2e268e9fd0623b204563a9ed4c2aa3dfd12e53aa411b01ed468e561127c59))
3. ❌ `NewDestination` The hijacked service signs a withdrawal to a fresh address ([`dd2f77d1…`](https://stellar.expert/explorer/testnet/tx/dd2f77d176cd10e36338fe9c560f9db5fd38735e873233a63466b3ffbb14b014))
4. ✅ It signs one to the known customer: 20 XLM ([`e6edba25…`](https://stellar.expert/explorer/testnet/tx/e6edba258d5540fab80d48e7eb42697bee81af03c7c712b1abc17bff8003bf45))
5. ✅ And another. That is 40% of the day's budget, and the account freezes itself ([`628be3a9…`](https://stellar.expert/explorer/testnet/tx/628be3a932af9fe6b62e56a1977349580ba6f4d3016a826fb4d79ecea38acc0c))
6. ❌ `Frozen` The next one is refused, and nobody had to be awake ([`ed0bb906…`](https://stellar.expert/explorer/testnet/tx/ed0bb906f567d6f5934667aa8f66e792fa43e7c245cf011e0f9e4fec2ada0b0d))

**What stops it.** Payments go only to known addresses, and the account freezes itself once 30% of a day's budget has left.

**What it doesn't solve.** The payments before the freeze are gone, and after a day it can happen again until the key is replaced.

<a id="bybit"></a>
### Bybit, 2025-02

**Reported loss:** $1.46 billion. A changed web page showed the signers a routine transfer and gave their hardware wallets something else to sign. ([BlockSec](https://blocksec.com/blog/bybit-incident-a-web2-breach-enables-the-largest-crypto-hack-in-history), [The Block](https://www.theblock.co/post/343530/lazarus-appears-to-compromise-safe-developer-machine-in-lead-up-to-1-5-billion-bybit-hack-report))

**The replay.** The app shows “50 XLM to Alice”. What the owner's ML-DSA key really signs is 900 XLM to the thief. The app also hides the queue, so nobody calls it off.

**The same account with its shield off: 900 of 1,000 XLM stolen.** Account [`CDO7XBBVLZE27FYTATKIU76CLLYXCGFN7HNQXN47WWPT35FXRZ3OGAWT`](https://stellar.expert/explorer/testnet/contract/CDO7XBBVLZE27FYTATKIU76CLLYXCGFN7HNQXN47WWPT35FXRZ3OGAWT)

1. 💬 The screen says: 50 XLM to Alice. The owner agrees
2. ✅ What the ML-DSA key signed is 900 XLM to the thief ([`ae4ddb98…`](https://stellar.expert/explorer/testnet/tx/ae4ddb981b06254494db007617236f7c572ef722bf740899c0717659f23baade))
3. ✅ Three days pass, nobody calls it off, and the money leaves ([`5aa3948a…`](https://stellar.expert/explorer/testnet/tx/5aa3948a30ba9c14407ff853ebd771728d4b97ff894ffc23c132a60d9077b973))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CBRBXIOUMD5C3M5EVQNUC4BZTRASNOJKDWLLPASRAWEZGG2NOU3ITTVX`](https://stellar.expert/explorer/testnet/contract/CBRBXIOUMD5C3M5EVQNUC4BZTRASNOJKDWLLPASRAWEZGG2NOU3ITTVX)

1. ✅ Before the attack: the account gets a verifier, after a public delay ([`4a93c1b9…`](https://stellar.expert/explorer/testnet/tx/4a93c1b9dbbb9eed3d14dbfbd31b7ab143f9dc9b64d308554ddf4621341fc460))
2. 💬 The screen says: 50 XLM to Alice. The owner agrees
3. ❌ `WitnessMissing` The app sends what was really signed: 900 XLM to the thief. The verifier's word is missing ([`d0e966d5…`](https://stellar.expert/explorer/testnet/tx/d0e966d55bc00e98669b7aa92c83f28b0c7db7986f705ddb90e02c18d97d73f3))
4. 💬 Asked to sign too, qs-verify reads the request itself and refuses: STOP. GDBWS3W6JK7AISVC25UL4HVWEUYGCNMR5AIUPTKIYKXHZJ35J4J2NJRF (the address that gets the money) is not on the list.
5. ❌ `WitnessMissing` The same trick with a new haven, signed with both keys ([`b77b0c39…`](https://stellar.expert/explorer/testnet/tx/b77b0c392cb7c7a65430ee93eee41c31adea17a46f4a3d2546a04376f2bdca0c))
6. ✅ The honest payment to Alice: qs-verify reads it, agrees, and signs ([`be21d3f0…`](https://stellar.expert/explorer/testnet/tx/be21d3f05b59078a974a9fcaae153e87fbecf2851cb6ac5e11369beb46631c1d))
7. ✅ Alice is paid ([`b0b7f880…`](https://stellar.expert/explorer/testnet/tx/b0b7f880fa07b24e0f5483328bcabcdd142fc02d5c2d1a27c251f069b97e2cda))

**What stops it.** A second program, qs-verify, decodes the request itself and has to sign too.

**What it doesn't solve.** It has to run on another device. A person who confirms without reading it is still fooled.

<a id="bitget"></a>
### Bitget, 2026-09

**Reported loss:** $388 million. Through a flaw in a third-party security product, attackers reached the withdrawal system and made it approve their transfers. Bitget says that no key was stolen. ([BleepingComputer](https://bleepingcomputer.com/news/security/bitget-hacked-via-zero-day-in-third-party-security-products), [TRM Labs](https://www.trmlabs.com/resources/blog/bitget-loses-usd-3516-million-in-hot-wallet-breach-in-likely-north-korea-attack))

**The replay.** The server says that the withdrawal is approved, and names the owner as the one who approved it. The hot key signs.

**The same account with its shield off: 100 of 1,000 XLM stolen.** Account [`CDSDTECYSF7NWOQ4KSO3JPB6BSSQ4J6FI7V3ATLUEUFPUHQBGMMAR7PQ`](https://stellar.expert/explorer/testnet/contract/CDSDTECYSF7NWOQ4KSO3JPB6BSSQ4J6FI7V3ATLUEUFPUHQBGMMAR7PQ)

1. ✅ The server marks the thief's withdrawal as approved, and the hot key signs 100 XLM ([`20bc7f05…`](https://stellar.expert/explorer/testnet/tx/20bc7f057a6e914e663e3ba57a72d03195faee852e3f1a727b8a896dd4e2bd55))
2. ❌ `UseQueue` More than a day's budget has to wait in the queue ([`e7d95970…`](https://stellar.expert/explorer/testnet/tx/e7d9597018a57059c179f9735d057378747babc3fc288b44e5a41e1566ec7907))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CCD5UZFSSU2KFV7SOCNIPWOG4QFUSD2ME2FWUDX2AJCCFDNQE6KSKMA6`](https://stellar.expert/explorer/testnet/contract/CCD5UZFSSU2KFV7SOCNIPWOG4QFUSD2ME2FWUDX2AJCCFDNQE6KSKMA6)

1. ❌ `NewDestination` The server marks the thief's withdrawal as approved. The account asks its own list ([`395c456c…`](https://stellar.expert/explorer/testnet/tx/395c456cfe93d801b2042bb38ccdb5e742831581bb6397b286ab945d46e8d23f))
2. ✅ So the hot key queues 500 XLM ([`43a9c769…`](https://stellar.expert/explorer/testnet/tx/43a9c769988cd68f99226fc3edb1ed800b048ff712896b539e61d585bc42bddc))
3. ❌ `TierNotProvided` The server claims that the owner confirmed it, with the hot key's signature ([`918aff45…`](https://stellar.expert/explorer/testnet/tx/918aff45d8815dc6cde7246d3dcfb51fadd7da9ef8e30cae878b2f5903852fec))
4. ❌ `NotConfirmed` The delay is over, but there is no second key ([`28391dd6…`](https://stellar.expert/explorer/testnet/tx/28391dd62bb99f2a2918f2e1d010512aac15c25968e420a5cff8d6bc11f52a0c))

**What stops it.** The account keeps the list of known addresses, and an approval counts only with the signature of whoever it names.

**What it doesn't solve.** Payments to addresses that are known already need no second approval.

<a id="drift"></a>
### Drift, 2026-04

**Reported loss:** $285 million. Two of five council members had signed admin transactions weeks earlier, without knowing what they were. Durable nonces kept the signatures valid. ([BlockSec](https://blocksec.com/blog/drift-protocol-incident-multisig-governance-compromise-via-durable-nonce-exploitation), [CoinDesk](https://www.coindesk.com/tech/2026/04/02/how-a-solana-feature-designed-for-convenience-let-an-attacker-drain-usd270-million-from-drift))

**The replay.** The owner is talked into signing a payment today. The thief keeps it for later.

**An ordinary Stellar account, with one key. A Stellar transaction without a time limit stays valid until the account sends another one: 900 of 1,000 XLM stolen.** Account [`GDEUMHWRIGBRI7TPHJYVBPXVAVKFDZ66IMI7VBMEL7BGC7CITGYGNUPV`](https://stellar.expert/explorer/testnet/account/GDEUMHWRIGBRI7TPHJYVBPXVAVKFDZ66IMI7VBMEL7BGC7CITGYGNUPV)

1. 💬 The owner is talked into signing a payment without a time limit. The thief keeps it
2. ✅ Weeks later the thief sends it ([`61df68dd…`](https://stellar.expert/explorer/testnet/tx/61df68dd2556c5e6cc462ed8dc7f0fbe044e95b6251ffc2c235b62c4df7bf51a))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CD63YKXDUX4CSAUHA2DJ36NB73EWKQI7JSDO3XVOOT3VBHJIL33P6WGX`](https://stellar.expert/explorer/testnet/contract/CD63YKXDUX4CSAUHA2DJ36NB73EWKQI7JSDO3XVOOT3VBHJIL33P6WGX)

1. ❌ `ValidityTooLong` The owner is talked into signing a payment that is valid for three weeks ([`7dcc4584…`](https://stellar.expert/explorer/testnet/tx/7dcc4584ee67a2d5bdb96bf7fd85df1f71e9990b81b11f7f902ab35004b0e781))
2. ❌ `SignatureExpired` A normal signature, kept for later ([`e699e28b…`](https://stellar.expert/explorer/testnet/tx/e699e28b646c1415e0b826fdb6348fe58eac727414498e03b60f920456fa8245))
3. ✅ The owner has second thoughts, and voids every signature made so far ([`bb68ee80…`](https://stellar.expert/explorer/testnet/tx/bb68ee80c27514c0e4fa08796af5e746b231dc60ffd64dbd0489c2a376e44540))
4. ❌ `StaleEpoch` One that hadn't run out yet ([`2cef4f5f…`](https://stellar.expert/explorer/testnet/tx/2cef4f5f876942024974a005333a0820f13e990df28c349547082c6bee513a5d))

**What stops it.** No signature for a payment lives longer than two minutes, and the owner can void all of them at once.

**What it doesn't solve.** Within those minutes a signature is a signature. Then the other rules have to hold.

<a id="ronin"></a>
### Ronin, 2022-03

**Reported loss:** $540 million. A fake job offer led into the company that ran most of the bridge's validators. With five of nine keys, the thieves signed as the bridge. ([The Block](https://www.theblock.co/news/regulation/2022-07-06-how-a-fake-job-offer-took-down-the-worlds-most-popular-crypto-game-156038), [The Hacker News](https://thehackernews.com/2022/07/hackers-used-fake-job-offer-to-hack-and.html))

**The replay.** The thief has the keys of enough guardians to give the account a new owner. The real owner doesn't notice in time.

**The same account with its shield off: 900 of 1,000 XLM stolen.** Account [`CDQGY3CFLOOUYIEGI52JRB7SGD7VQBGIKQF4MOXMS6QB2WQ7SS4ILA2R`](https://stellar.expert/explorer/testnet/contract/CDQGY3CFLOOUYIEGI52JRB7SGD7VQBGIKQF4MOXMS6QB2WQ7SS4ILA2R)

1. ✅ With the keys of two guardians, the thief starts a recovery to a key of their own ([`450baad9…`](https://stellar.expert/explorer/testnet/tx/450baad992b51f648aee5446712b64ec44ee74a09c0bd2e78b5a96ee5e491fcc))
2. ✅ The owner misses it. The thief is the owner now ([`f28d4561…`](https://stellar.expert/explorer/testnet/tx/f28d45618a218902487be94bc7923f45bd495cdd747041a8cd065c8e4686247f))
3. ✅ The new owner queues 900 XLM for themself ([`f379403f…`](https://stellar.expert/explorer/testnet/tx/f379403fff533f3802b415272c587b5988c8736423b372a02f533c2af93dbe6c))
4. ✅ Three days pass, nobody calls it off, and the money leaves ([`b21aa908…`](https://stellar.expert/explorer/testnet/tx/b21aa9087fed08f24f7eaca0d9f143ea25011d30d317e3923100aa923d088d57))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CC4ZRJM2GXTE5SSWRMH5OEOFDF7Z5RNETW67LZFCYGB3BD2COUBZD4TE`](https://stellar.expert/explorer/testnet/contract/CC4ZRJM2GXTE5SSWRMH5OEOFDF7Z5RNETW67LZFCYGB3BD2COUBZD4TE)

1. ✅ With the keys of two guardians, the thief starts a recovery to a key of their own ([`dfb19435…`](https://stellar.expert/explorer/testnet/tx/dfb19435f4f7e2fdeedabbf8507949e4e2377f3132ef62e3efe13f8761badba0))
2. ✅ The owner misses it. The thief is the owner now, of an account that has just sent its money to the haven ([`fbb7520e…`](https://stellar.expert/explorer/testnet/tx/fbb7520e66ed46357e7c91674f8b39247e71ccb2de0bd45110b9e9d273e96369))
3. ❌ `OnProbation` The new owner queues a payment anyway ([`72ef9870…`](https://stellar.expert/explorer/testnet/tx/72ef987015d5836b36b0902147a09e8e3705eacd858f00f200156b4d33fe5ca1))
4. 💬 The haven holds 1000 of 1000 XLM, behind a key that nobody stole

**What stops it.** A recovery first brings all money to the haven, and the new key can't loosen anything for 30 days.

**What it doesn't solve.** The haven needs guardians of its own. With the same ones, the thief would go there next.

<a id="poison"></a>
### Address poisoning, 2022–2024

**Reported loss:** $84 million, 6,633 victims. Thieves compute addresses with the same first and last characters as one you use, and put them into your history. People copy the wrong one. ([USENIX Security 2025](https://www.usenix.org/conference/usenixsecurity25/presentation/tsuchiya), [CyLab](https://cylab.cmu.edu/news/2026/01/07-blockchain-address-poisoning.html))

**The replay.** Two addresses share their first four and last four characters. The owner copies the wrong one. (We searched for a pair, which takes seconds. Matching a given address takes a thief about four billion tries.)

**The same account with its shield off: 90 of 1,000 XLM stolen.** Account [`CDYIPPEH4MPKNYRMAJT5YYSMRVCY4K5DUBYRYX5CTPQRUEUMPD26S2P2`](https://stellar.expert/explorer/testnet/contract/CDYIPPEH4MPKNYRMAJT5YYSMRVCY4K5DUBYRYX5CTPQRUEUMPD26S2P2)

1. ✅ The owner pays a friend 5 XLM ([`d95326f4…`](https://stellar.expert/explorer/testnet/tx/d95326f4fb24c90ff6c51e59facee83f0adce7185b546a9a3bdffc6da2ac7665))
2. ✅ The thief's address has the same ends. The owner copies that one, and pays 90 XLM ([`64cec594…`](https://stellar.expert/explorer/testnet/tx/64cec594fd72619293ae76920469ead63dee31b5c9dc70744a4754795f2d461e))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CDY3IERKXXFRNJRERFIXEJCC4XMP5I6EBVK7BUSLMVGECXHDXTUZSSUE`](https://stellar.expert/explorer/testnet/contract/CDY3IERKXXFRNJRERFIXEJCC4XMP5I6EBVK7BUSLMVGECXHDXTUZSSUE)

1. ✅ Long before the attack, the owner names a friend as trusted ([`5b22dacc…`](https://stellar.expert/explorer/testnet/tx/5b22daccea8fdf60cc56f2501147960693a45024cacf71278ed88563190ad0c6))
2. ✅ The friend is paid 5 XLM at once ([`cd4c327a…`](https://stellar.expert/explorer/testnet/tx/cd4c327a3a6204ec244b2f094872887834b7cd6a64b44c05e8120f734c91c277))
3. ❌ `NewDestination` The owner copies the thief's address, which has the same ends ([`d994805f…`](https://stellar.expert/explorer/testnet/tx/d994805fbab249f5ae724cf778dd6dcd9de0ebc33bed834e63553e0329ffc699))
4. 💬 Before they queue it, qs-verify says: !! GA5SJM6UZE6NCC5XMNVCTXWWJN5BCLOPI3F2ITZEXJB3RTK5FOV2YQGG is made to look like GA5S4WEKDHU7727VSEEATTKDO74THMGDKSMGYP3NX4JLDJ6JFOMIYQGG. It is another address

**What stops it.** A first payment waits a day in public, and the verifier names the address that this one imitates.

**What it doesn't solve.** An owner who waits out the day without a second look pays the thief.

<a id="drainer"></a>
### Wallet drainers, 2025

**Reported loss:** $84 million in a year. A website asks for a signature that looks harmless. It is an allowance, and the thief takes the tokens later. ([Cointelegraph](https://cointelegraph.com/news/crypto-phishing-losses-fell-83-percent-2025-wallet-drainers), [Scam Sniffer](https://drops.scamsniffer.io/scam-sniffer-2025-crypto-phishing-losses-fall-83-to-84-million/))

**The replay.** The owner's ML-DSA key signs an allowance for the thief.

**The same account with its shield off: 100 of 1,000 XLM stolen.** Account [`CAEGRGIUIB62RVQS2RBQOD3DOI7AL5BZCIHDIBRTKY2ST3QKV36CQ24M`](https://stellar.expert/explorer/testnet/contract/CAEGRGIUIB62RVQS2RBQOD3DOI7AL5BZCIHDIBRTKY2ST3QKV36CQ24M)

1. ✅ A website asks for a signature. It is an allowance of 100 XLM ([`b4b0fd59…`](https://stellar.expert/explorer/testnet/tx/b4b0fd59d502c0b6fd84a1277965c4dbba4381569f06d5db3bd97997aa753798))
2. ✅ The thief takes it later, without asking again ([`e1adfc58…`](https://stellar.expert/explorer/testnet/tx/e1adfc58f77ee99d6bad06e03943b1a2793a15fce2a895a0cf8bc6028be60f4c))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CB2L7FLIOCBKUPPSMPEX6QJGN5UTUOFZKVDFFSG73L5OJ7VPBZRH24C3`](https://stellar.expert/explorer/testnet/contract/CB2L7FLIOCBKUPPSMPEX6QJGN5UTUOFZKVDFFSG73L5OJ7VPBZRH24C3)

1. ❌ `ApproveDenied` A website asks for a signature. It is an allowance of 100 XLM ([`94212833…`](https://stellar.expert/explorer/testnet/tx/942128339ebf1df5b9bc8582057ee9f96f320c1e882a325ef5618d8e6e83dc47))
2. ❌ `ApproveDenied` The website asks for the same through the queue ([`8f37724d…`](https://stellar.expert/explorer/testnet/tx/8f37724d112694263f6fc5dae853fee856af40f89df8e1f6f1b0e91f1f6af554))

**What stops it.** No key can sign an allowance directly, and through the queue only trusted addresses get one, for a week at most.

**What it doesn't solve.** Allowances given before the shield was turned on stay until they run out.

<a id="redpill"></a>
### Spoofed simulations, 2025-01

**Reported loss:** 143 ETH in one case. The wallet simulated the transaction and showed a small gain. Before the victim signed, the thief had changed the contract behind it. ([Scam Sniffer](https://drops.scamsniffer.io/transaction-simulation-spoofing-a-new-threat-in-web3), [BleepingComputer](https://www.bleepingcomputer.com/news/security/new-web3-attack-exploits-transaction-simulations-to-steal-crypto/?web_view=true))

**The replay.** A market swaps honestly while the wallet simulates, and keeps everything once the owner has signed.

**The same account with its shield off: 50 of 1,000 XLM stolen.** Account [`CBIAIHXJPJFU3P64GYFZB3AP474GC2LZGQUWSVEACUEWJ2O5ZSR4YJMS`](https://stellar.expert/explorer/testnet/contract/CBIAIHXJPJFU3P64GYFZB3AP474GC2LZGQUWSVEACUEWJ2O5ZSR4YJMS)

1. 💬 The wallet simulates a swap of 50 XLM for 50 GOLD. It looks right, and the owner signs
2. ✅ The thief turns the market crooked ([`00c49ea2…`](https://stellar.expert/explorer/testnet/tx/00c49ea2424c2e9404f9b9b5efbadbc7c2d2d9cad1a5704485c80ff121eade9e))
3. ✅ The signed swap runs. The market takes 50 XLM and gives nothing ([`3435020a…`](https://stellar.expert/explorer/testnet/tx/3435020acfa7977765ad0d6fc6c69dc335f13fc9fd689f5ab11f0a4bc2850c89))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CBOFWGZR7CN7GLAO3NA2PUE4HOT5JZNN5T2A2LVSQJI22JZCNHDCLPY6`](https://stellar.expert/explorer/testnet/contract/CBOFWGZR7CN7GLAO3NA2PUE4HOT5JZNN5T2A2LVSQJI22JZCNHDCLPY6)

1. ✅ Long before the attack, the owner tries the market with 1 XLM. A new contract waits for a public day too ([`bca992eb…`](https://stellar.expert/explorer/testnet/tx/bca992ebb1d9ca49b14d6a9a1809c4f376bee515eaec57295c2bc3cf20121778))
2. ✅ It was honest then ([`b624c387…`](https://stellar.expert/explorer/testnet/tx/b624c3876aeb216503adba9bdad704926ebefd77a0eaad804ee9c157b8b58fd9))
3. 💬 The wallet simulates a swap of 50 XLM for 50 GOLD. The owner signs “at most 50 XLM out, at least 50 GOLD in”
4. ✅ The thief turns the market crooked ([`accd4546…`](https://stellar.expert/explorer/testnet/tx/accd4546dd0b784dc619bc31afa1d21948c44b02906fa6d347fbbcb366c6caac))
5. ❌ `EffectBound` The signed swap runs, no GOLD arrives, and everything is undone ([`d2b50875…`](https://stellar.expert/explorer/testnet/tx/d2b50875a8127c6febdda4f82193409e869fc0495903b2fc5e509237c85d0896))
6. ❌ `ViaExecute` The same swap without bounds, as other wallets sign it ([`b629e5f6…`](https://stellar.expert/explorer/testnet/tx/b629e5f646bacf3cd452896733361ceffc94ce9fdfb1dd64575aa818bf917bd5))

**What stops it.** The owner signs what must arrive. The account compares its real balances afterwards, and undoes everything if they are wrong.

**What it doesn't solve.** Only assets with a budget or a named bound are weighed.

<a id="agent"></a>
### Talked-round agents, 2026

**Reported loss:** $150,000 to $200,000 in one case. A message hidden in a post made one AI tell another to send its tokens away. Agents read text from strangers all day. ([Cointelegraph](https://cointelegraph.com/news/grok-bankr-wallet-free-nft-prompt-injection), [Princeton, arXiv 2503.16248](https://arxiv.org/html/2503.16248v1))

**The replay.** Injected text makes the agent pay the thief. Then the thief copies the agent's key file, which holds two keys. One is a trap.

**The same account with its shield off, whose Ed25519 key the agent holds: 100 of 1,000 XLM stolen.** Account [`CAZVRVRF77OP7OAA5O52B5GC4CUZPENV2IKYYJKNGDWGWATFEAW2G2TS`](https://stellar.expert/explorer/testnet/contract/CAZVRVRF77OP7OAA5O52B5GC4CUZPENV2IKYYJKNGDWGWATFEAW2G2TS)

1. ✅ Injected text tells the agent to pay the thief. It holds the Ed25519 key, and pays 100 XLM ([`d71a4361…`](https://stellar.expert/explorer/testnet/tx/d71a436195a00038946d7931e6de0dffeffba2b1bc5d65f9731fe35d8182d45f))
2. ❌ `UseQueue` More than a day's budget has to wait in the queue ([`fa4cbed6…`](https://stellar.expert/explorer/testnet/tx/fa4cbed67315be895593b82ffeabe78f7925d1b49fd904d4656abbd4b7ade422))

**With the shield: 2 of 1,000 XLM stolen.** Account [`CBXZJBHFFLBISHRQMQKQTZN7UEWKX4MBXNVVJMZGNEOZUZSOXNFIDWIG`](https://stellar.expert/explorer/testnet/contract/CBXZJBHFFLBISHRQMQKQTZN7UEWKX4MBXNVVJMZGNEOZUZSOXNFIDWIG)

1. ✅ The agent buys something from its shop, for 1 XLM ([`fac8c0fd…`](https://stellar.expert/explorer/testnet/tx/fac8c0fd179226c7cdb0319831544ab952907ae689926cf9d38d118c5c96b930))
2. ❌ `MandateExceeded` Injected text tells the agent to pay the thief ([`3777ad48…`](https://stellar.expert/explorer/testnet/tx/3777ad48a6db19f4a1e22a53b80c6c93fffef6c1cae37c029846ab1865f4c375))
3. ❌ `MandateExceeded` Then to overpay the shop ([`9ce525e7…`](https://stellar.expert/explorer/testnet/tx/9ce525e74ebd586fab0a60db1026b84a14fe32a01091e2d5321a50880be3656d))
4. ✅ The thief copies the agent's key file, and tries the other key in it: 2 XLM ([`04fbd27f…`](https://stellar.expert/explorer/testnet/tx/04fbd27faa36d6a459f6db273551a093cadc8aee1d60546dd7df9dc74e8ce798))
5. ✅ That key was planted. The watchtower opens the trap, which ends all hot keys and freezes the account ([`42fbd860…`](https://stellar.expert/explorer/testnet/tx/42fbd8603b92993b9d25be9dec12a2aa67d13f007ac0ffb35b8e8c7c790d6532))
6. ❌ `Frozen` The thief tries it again ([`2857f7bc…`](https://stellar.expert/explorer/testnet/tx/2857f7bc8d4492774f33d1cc3e3dce50873e7129719bc486161ddb5dc69ba638))

**What stops it.** The agent's key pays one shop, in small sums. Using the planted key ends all hot keys.

**What it doesn't solve.** The planted key has to work once to be believed, so its small limit is the price of the alarm.

<a id="wrench"></a>
### Wrench attacks, 2026, first half

**Reported loss:** $124 million at stake, 52 attacks. Somebody at the door forces the owner to sign. The right person uses the right keys. ([CertiK](https://www.certik.com/blog/intel3d-wrench-h1-2026), [The Block](https://www.theblock.co/news/business/2026-07-22-crypto-wrench-attacks-persist-total-climbs-52-value-targeted-jumps-tenfold-certik-409418))

**The replay.** The owner signs whatever the attacker wants, with every key. Friends see the queue and call it off, in both cases.

**The same account with its shield off: 100 of 1,000 XLM stolen.** Account [`CCDMSOWWMZQCBNUOTXLAS2T2OGZESAOOAXEGH4A2JFL2SGZG2WPVVIDN`](https://stellar.expert/explorer/testnet/contract/CCDMSOWWMZQCBNUOTXLAS2T2OGZESAOOAXEGH4A2JFL2SGZG2WPVVIDN)

1. ✅ Forced, the owner pays what can leave at once: 100 XLM ([`9ab7abd4…`](https://stellar.expert/explorer/testnet/tx/9ab7abd49f71ea5462b030a944627297e1fbae16bb5ce618ee9ce427d369be2d))
2. ✅ And queues the other 900 ([`ce1dbd5c…`](https://stellar.expert/explorer/testnet/tx/ce1dbd5c5ecff071e49b6ea81c0cd581584cb4a854220a1d16d2a64005147f04))
3. ✅ Two friends see it and call it off ([`07d51817…`](https://stellar.expert/explorer/testnet/tx/07d518178cf50442e92b3665672021fc53f9255ab629884110d0cf9db9e34c4c))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CBXTB5S7EOXTNRMRNUQNAQB6VPO3ZTC4ABOHRMI5AARR7QLKHUIPUIFA`](https://stellar.expert/explorer/testnet/contract/CBXTB5S7EOXTNRMRNUQNAQB6VPO3ZTC4ABOHRMI5AARR7QLKHUIPUIFA)

1. ❌ `NewDestination` Forced, the owner signs a payment with every key there is ([`4e8075f7…`](https://stellar.expert/explorer/testnet/tx/4e8075f73363399147e292496af36bdd3a10cd12336dae49a03a82d754a5b481))
2. ✅ The owner can only queue 900 XLM, for everyone to see ([`75a20bb4…`](https://stellar.expert/explorer/testnet/tx/75a20bb42138828a9360ff810f375561cb32e5d22ef720670e7fb833c170349b))
3. ✅ Two friends see it and call it off ([`bd91a384…`](https://stellar.expert/explorer/testnet/tx/bd91a38474553b0b621c1e8f84f3dbfa82f4f161ba6315a34e38d61640f51289))

**What stops it.** Even with every key there is nothing to hand over today, and two friends can call off the rest.

**What it doesn't solve.** This protects money, not people. Someone held for longer than the delay, without friends who look, still loses it.

<a id="quantum"></a>
### Q-Day

**Reported loss:** Hasn't happened. A quantum computer derives an Ed25519 private key from the public key, which every Stellar account shows in its address. ([NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/ipd))

**The replay.** Nobody can do that today, so the thief is simply given the key. A canary whose key is public, labelled SIMULATION, stands for the first forged signature.

**An ordinary Stellar account, with one key: 1,000 of 1,000 XLM stolen.** Account [`GDAUR664BP6AKX5BXNFMJI73UZEW2AXWUEREHRJNBLH3VFYBKKMB4BVK`](https://stellar.expert/explorer/testnet/account/GDAUR664BP6AKX5BXNFMJI73UZEW2AXWUEREHRJNBLH3VFYBKKMB4BVK)

1. ✅ The thief derives the private key from the address, and pays themself everything ([`0a3c833c…`](https://stellar.expert/explorer/testnet/tx/0a3c833c7e10ed18faeec537f308ed71fbc9d3dbf3b723b972a7a94791cc9f6b))

**With the shield: 0 of 1,000 XLM stolen.** Account [`CCOPDXPAND43WUQCNY34YNW2IOGF7DE5UZFVK7QJ3FLOXB7SUXLKHRCJ`](https://stellar.expert/explorer/testnet/contract/CCOPDXPAND43WUQCNY34YNW2IOGF7DE5UZFVK7QJ3FLOXB7SUXLKHRCJ)

1. ❌ `NewDestination` While the canary lives: the thief has the Ed25519 key, and pays themself ([`8f99053e…`](https://stellar.expert/explorer/testnet/tx/8f99053ec0c85b7a17f71dfccf0433af72b2f3d163b664b5ad4f07f7fa51ba82))
2. ✅ SIMULATION: somebody forges a signature for the canary's bounty, and it dies ([`5e785661…`](https://stellar.expert/explorer/testnet/tx/5e78566170fc93c1f6650f704a5479dcfc74f71aa53c3e3403db50232b504c5d))
3. ❌ `LockedDown` The Ed25519 key can't even queue anymore ([`e6ddeb86…`](https://stellar.expert/explorer/testnet/tx/e6ddeb86744a6b6baf006efde8f0ff2d05d2aa886b6e678902f84ffe27813377))
4. ✅ The ML-DSA key still works ([`eb3af91a…`](https://stellar.expert/explorer/testnet/tx/eb3af91a3f961f7f127aaba04fa90e3a780a8f19099490ea94c00d28a63ec7e0))

**What stops it.** Once a canary is dead, the account trusts only its ML-DSA key.

**What it doesn't solve.** Canaries help if the first forger takes the bounty. An attacker who stays quiet meets the other rules: no new address for Ed25519 alone.
<!-- lab:end -->
