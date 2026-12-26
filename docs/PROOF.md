# Proof

Every row is a testnet transaction you can open. The attacks are really submitted, with valid fees and enough resources, and the script only accepts them if they fail on chain with exactly this error. `npm run verify` checks all of it again.

[Version 1](#version-1) · [Version 2](#version-2) · [Deployed contracts](#deployed-contracts)

## Version 1

`npm run demo`, about 2 minutes. The delays are shortened so that it finishes: the guardian delay is 10 ledgers and the hybrid phase 1 ledger. Rows 15 to 17 and 19 to 20 use **simulation** canaries whose keys are public. Nobody has broken Ed25519 or P-256.

<!-- proof:start -->
Run of 2026-12-26 09:22 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 1 | deploy via factory at the predicted address | ✅ | [`ba0e2b9f…`](https://stellar.expert/explorer/testnet/tx/ba0e2b9fcab120312c976e0a59e51f25115d6285670e795320fb1e71e04ce21f) |
| 2 | Classical: Ed25519 spends 10 XLM | ✅ | [`8f74332a…`](https://stellar.expert/explorer/testnet/tx/8f74332a82ee1829785c88f0c0ccd63c487e0995fe63f49296e1a76b4f8e0090) |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, both canaries, sunset 2030 | ✅ | [`924bd9d4…`](https://stellar.expert/explorer/testnet/tx/924bd9d4544d1659c7a70c8b9faab706427d2a98bd36337d104c58e1d28b6009) |
| 4 | Armed: forged Ed25519 tries to replace the PQ key | ❌ `InsufficientSignature` | [`5837640d…`](https://stellar.expert/explorer/testnet/tx/5837640d9f8e1bbb7a5ef15c069f4ab4ad18ce30931a47b3a83a9261ae1ac368) |
| 5 | Armed: Ed25519 spends above its allowance | ❌ `AllowanceExceeded` | [`b689ef62…`](https://stellar.expert/explorer/testnet/tx/b689ef627d49c85d724165bd5d9dd5cf73d3af32a9c6039c24432e90c46438cc) |
| 6 | session key spends 5 XLM within its cap | ✅ | [`affeacdb…`](https://stellar.expert/explorer/testnet/tx/affeacdb340d52d1e732536c16c6e0c23ef8568144c7dbce23ded53baf7a3c89) |
| 6a | add a session key capped at 5 XLM per hour | ✅ | [`5607b497…`](https://stellar.expert/explorer/testnet/tx/5607b49723a9f048eb14d7402be4354cd4a5242d2c917f255810c5945168c723) |
| 7 | session key exceeds its cap | ❌ `SessionCapExceeded` | [`cff74b9d…`](https://stellar.expert/explorer/testnet/tx/cff74b9d16e96f8962054ec90252b084ab80377e01cbf1079c4e486e232aff99) |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | ✅ | [`0c3b708e…`](https://stellar.expert/explorer/testnet/tx/0c3b708e003da96b6952dbb3c67d9c5cc69cec34802bb1c57348b5686a498558) |
| 9 | Hybrid: Ed25519 alone tries to spend | ❌ `InsufficientSignature` | [`7094f6d0…`](https://stellar.expert/explorer/testnet/tx/7094f6d02d6ce6dbe7964ab9cd308fb31685664173ed40f8739a5617841cd28d) |
| 9b | Hybrid: Ed25519 + ML-DSA spend | ✅ | [`54c61e8b…`](https://stellar.expert/explorer/testnet/tx/54c61e8b3d4ce42c53c660806092094e3f126fa47993a7172e64c1fa8e95479e) |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | ✅ | [`5308a260…`](https://stellar.expert/explorer/testnet/tx/5308a260df4ae7d9dc12be73a792416ddb98157e553356f9d403d26f1f662ec9) |
| 11 | the old Ed25519 key signs a fresh transfer | ❌ `NoClassicalKey` | [`461efd3b…`](https://stellar.expert/explorer/testnet/tx/461efd3b882aa9ab73205cfb6654fb62e1d39525905df0cf4c36fb90dfe6d828) |
| 12 | replay of that exact signed authorization | ❌ `NonceUsed` | [`f9d6ac0d…`](https://stellar.expert/explorer/testnet/tx/f9d6ac0dce59a47924b3bc440170475fba6681960a8d6d1cf73ec8c2c5e40500) |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | ✅ | [`41d464b6…`](https://stellar.expert/explorer/testnet/tx/41d464b6a6aa51d6e5a0d7fa58c7aa661721ab0c983fe40283146dc8d752b370) |
| 12b | a genuine signature that was never used, after it expired | ❌ `AuthorizationExpired` | [`dff3d788…`](https://stellar.expert/explorer/testnet/tx/dff3d788d8ed66ff49cf08f9feb39f7532b75c1f6fd941e7ee9eadff9cad313b) |
| 13a | 2 of 2 post-quantum guardians start a recovery | ✅ | [`5f4a0109…`](https://stellar.expert/explorer/testnet/tx/5f4a010914f33a987775b3891bad28bd566d9aa04425d421768509c40237c663) |
| 13b | the owner vetoes it | ✅ | [`7507fb7f…`](https://stellar.expert/explorer/testnet/tx/7507fb7f67451907f0024e47d82423bcbb04d1a395b8d889f32d9209f5dffd9c) |
| 14 | anyone executes it after the delay | ✅ | [`f52dd7a1…`](https://stellar.expert/explorer/testnet/tx/f52dd7a163b035d12a38f908ff5945d7bdfd04ab07bf323ea57c778594134be9) |
| 14a | guardians start a second recovery | ✅ | [`e0e62bd2…`](https://stellar.expert/explorer/testnet/tx/e0e62bd27ce0336fb4f64ae16ffd37b404574fec4f7554002dbd28b49a85e989) |
| 14b | executing before the delay has passed | ❌ `RecoveryNotReady` | [`668a30d1…`](https://stellar.expert/explorer/testnet/tx/668a30d1a92fe901e21c87bcae6fb5375a0cb05a4221700ddf4953c3d4be2e64) |
| 14c | the recovered key spends | ✅ | [`16cdbc9d…`](https://stellar.expert/explorer/testnet/tx/16cdbc9d33c1d989b918061bf1ed8156698df9ae038cfd9b03165bef4b5b0a68) |
| 15 | sync_canaries (permissionless) → LOCKDOWN | ✅ | [`3a964c9e…`](https://stellar.expert/explorer/testnet/tx/3a964c9ec10e438659c4e06db3607dd5ab499cbbf4e4d58df0bfd5fe4a9ee646) |
| 15a | Armed: Ed25519 works while the canary is alive | ✅ | [`25e8dcb9…`](https://stellar.expert/explorer/testnet/tx/25e8dcb97b35327ffec554bf953063b982e5df7edd9f6594619d7c06691fa709) |
| 15b | SIMULATION canary trips and pays its bounty | ✅ | [`30706b84…`](https://stellar.expert/explorer/testnet/tx/30706b84242a5f60e73658013df297b8fe97384d940feb58363237bcdfb8ed3d) |
| 16 | Ed25519 spend after lockdown | ❌ `LockedDown` | [`1c1d0e61…`](https://stellar.expert/explorer/testnet/tx/1c1d0e61e2ccc1d84024eae507538c8cd80205b7e53650b7323093b8fd81344b) |
| 16b | ML-DSA still controls the account | ✅ | [`709b67d7…`](https://stellar.expert/explorer/testnet/tx/709b67d79308aeab4d32f12dcc67aa616f65f6bb8548ac694e72884d2e3d708c) |
| 17 | front-runner submits a copied canary signature | ❌ `InvalidSignature` | [`790aeb84…`](https://stellar.expert/explorer/testnet/tx/790aeb845970f2fc6e6f080bd46fbdae141aea0504a99952372a396247ddb2a7) |
| 18 | the same sheet is used a second time | ❌ `BreakGlassInvalid` | [`c33d37c2…`](https://stellar.expert/explorer/testnet/tx/c33d37c2724b3476e31db384854c922c8a4bb9eb9bfb51458d2c87bb8e5b303e) |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | ✅ | [`f56f829b…`](https://stellar.expert/explorer/testnet/tx/f56f829b993a793e55c966dba17ab74d617f03604ea427eb404a482d2511c92e) |
| 19 | OpenZeppelin account: Ed25519 spends after the trip | ❌ `PostQuantumRequired` | [`fde5f35b…`](https://stellar.expert/explorer/testnet/tx/fde5f35bc51e6e2c61ee1f0cc94c1974fce9346a45e462fdf0ff687677e445f4) |
| 19a | deploy a stock OpenZeppelin account with Ed25519, ML-DSA and the canary policy | ✅ | [`93d49c93…`](https://stellar.expert/explorer/testnet/tx/93d49c93069b11b748aacafed2b08cf1717d7d60b0513ffd02168d5dc15fdf2b) |
| 19b | OpenZeppelin account: Ed25519 spends while the canaries are alive | ✅ | [`d74b0bf0…`](https://stellar.expert/explorer/testnet/tx/d74b0bf0742e3495b87f70352581fb5b267f801f0ca05c7b11c90d96ab1ddf23) |
| 19c | SIMULATION canary on P-256 trips | ✅ | [`c858f505…`](https://stellar.expert/explorer/testnet/tx/c858f505ca2ac86ecc7133dea702646e115185b94e6aaa22be39956e803480d1) |
| 20 | OpenZeppelin account: ML-DSA still spends | ✅ | [`67b4899b…`](https://stellar.expert/explorer/testnet/tx/67b4899b02535a6bec8d02111ec88814e2c17904a315ded26f2177fec93ff233) |
<!-- proof:end -->

## Version 2

`npm run demo:v2`, about 8 minutes. A "day" of these accounts lasts 10 or 20 seconds. That setting is part of the account, it is visible on chain, and an account that uses it can never reach the last security stage. The council, the auditor and the bad release are made up for the drill. Row 63 trips a **simulation** canary.

<!-- proof-v2:start -->
Run of 2026-12-26 09:15 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 35 | a hot account and its cold haven are born in one transaction | ✅ | [`9021f624…`](https://stellar.expert/explorer/testnet/tx/9021f62449be05222d76a47c896e44208a4252f0ce49f4ea1df0ad274f67afec) |
| 35a | the Ed25519 key pays 10 XLM at once, from the instant budget of 100 a day | ✅ | [`4235c0e0…`](https://stellar.expert/explorer/testnet/tx/4235c0e022b82e7d5ba8a7094cae6fcad8ccef5d95e5ba2b366efa9fbad247c2) |
| 36 | the thief pays out 101 XLM | ❌ `UseQueue` | [`9b35abdf…`](https://stellar.expert/explorer/testnet/tx/9b35abdfb503be65298dc4ff42ee263fae85535889f323663c01db7a7246b3c1) |
| 37 | the thief queues 600 XLM instead, for everyone to see | ✅ | [`a17f1d27…`](https://stellar.expert/explorer/testnet/tx/a17f1d2781981658e926e5e152c7f6782e6ec3184c291f3e3d3494b4f0db552e) |
| 38 | the thief executes it before the delay is over | ❌ `QueueNotReady` | [`1f8e73c2…`](https://stellar.expert/explorer/testnet/tx/1f8e73c204bdc815a1cbc9dc74733c46f007465ace9a3524a9b493b858480b49) |
| 39 | the owner calls it off with ML-DSA | ✅ | [`a6e1b437…`](https://stellar.expert/explorer/testnet/tx/a6e1b437761f3505a2648208dfce4139f1093a9cae068c3ebfa777d49630b0ab) |
| 39a | the thief executes it all the same | ❌ `NotFound` | [`b9765bb1…`](https://stellar.expert/explorer/testnet/tx/b9765bb131db139865d861e5a73384ef5050914260b3dd1a428d43e510d4e3fb) |
| 40 | the thief calls off the owner's payment | ❌ `TierTooLow` | [`6b7385c4…`](https://stellar.expert/explorer/testnet/tx/6b7385c4046af439fc962590683799a4bd674687f627132e7924a2a710dc2a4f) |
| 40a | the owner queues 200 XLM | ✅ | [`792fdc07…`](https://stellar.expert/explorer/testnet/tx/792fdc07d5672dbf5a18d08de47c638b114027999e9dd06e7ded51a91ab022ba) |
| 40b | after the delay anyone can execute the owner's payment | ✅ | [`b189fe59…`](https://stellar.expert/explorer/testnet/tx/b189fe59111656fef153f27948751727114f96489abb1ca98d4ed0eccf040007) |
| 41 | the thief makes themself the haven | ❌ `InsufficientSignature` | [`24923015…`](https://stellar.expert/explorer/testnet/tx/24923015b06d2033a3bcff15e65ea5ff1aa07cba0a8fc1b1473b0bb138e64f34) |
| 42 | two guardians call it off | ✅ | [`4ca08dec…`](https://stellar.expert/explorer/testnet/tx/4ca08decdb298c4f23c78c2f2796e9f9ce13afb1312452ea7dd66ea43d10ebde) |
| 42a | a thief with BOTH keys proposes it: it has to wait 14 days | ✅ | [`7235ed42…`](https://stellar.expert/explorer/testnet/tx/7235ed42ac52dfe13db8d0b20ca1029cd1682e5ea7bc744fbe1931257d74feb5) |
| 43 | the helper moves everything to the haven, the only place it can | ✅ | [`ada39a15…`](https://stellar.expert/explorer/testnet/tx/ada39a151c1e14c72b29fad8c88d329544df9370d39edc7f9287fa2ddfea0ea1) |
| 44 | a phished ML-DSA signature that was still valid | ❌ `StaleEpoch` | [`8f59f205…`](https://stellar.expert/explorer/testnet/tx/8f59f2051292d9435c72cba88fc07072710bfc606a8ce9dc9f61bef0799d36f6) |
| 44a | the owner voids every signature made so far | ✅ | [`5699eb2f…`](https://stellar.expert/explorer/testnet/tx/5699eb2f22ca462202fbd14a250b0b0b0dc87ff30eb83abc6d437d1c26efb3cf) |
| 45 | a wallet is tricked into signing for a whole day | ❌ `ValidityTooLong` | [`20ec5395…`](https://stellar.expert/explorer/testnet/tx/20ec539556cd65ef5af0fb8c9227063d027a879a86afca4ea8d46169e4509581) |
| 45a | a genuine ML-DSA signature, seconds after it expired | ❌ `SignatureExpired` | [`f0e3091f…`](https://stellar.expert/explorer/testnet/tx/f0e3091f9e83f77345b4d6042fd0efde805f442f7c4ff39fe9a7900c8bb43444) |
| 46 | the helper tries to pay itself | ❌ `InvalidSignature` | [`ea06c7ae…`](https://stellar.expert/explorer/testnet/tx/ea06c7ae10cc3d33bc3ab3fab74bbe073eacf97679c0cf730df13c25f773287d) |
| 47 | the thief pays from a frozen account | ❌ `Frozen` | [`82f8cf87…`](https://stellar.expert/explorer/testnet/tx/82f8cf870342d51b060d6024269874034b6f4264f055d31f2af47508afbb2a19) |
| 47a | one guardian freezes the account | ✅ | [`16facfe5…`](https://stellar.expert/explorer/testnet/tx/16facfe50318f666f4ed21177f64277c369ad03d02e7f3a3c49792b9e49fbdc7) |
| 48 | the freeze ends by itself, and the owner pays | ✅ | [`8333013b…`](https://stellar.expert/explorer/testnet/tx/8333013b8a126495fc381b374ef30bc1386eaa31d7d081ea1a2f64d09d935f57) |
| 49 | 3.0.0 goes live: the followers A and B switch in one ledger, pinned C doesn't | ✅ | [`e73d48ac…`](https://stellar.expert/explorer/testnet/tx/e73d48ac61b495c49af71c11dee09dfbcfc70b0febbf1e43113740cdf2deccaa) |
| 49a | a release registry whose council is three post-quantum accounts | ✅ | [`04a3800a…`](https://stellar.expert/explorer/testnet/tx/04a3800a8422f91ce3d9c08ee16620582ae61aa3897c9d89024e3b26dfd4d974) |
| 49b | release 3.0.0 is audited, soaked on the canary ring, and scheduled with 14 days' notice | ✅ | [`c5b1693d…`](https://stellar.expert/explorer/testnet/tx/c5b1693d04c4cddac74cd54550c1f31c5dc27525ca6c68b0a59c5c4518658144) |
| 50 | anyone has the strict account B pin itself in time | ✅ | [`9450c133…`](https://stellar.expert/explorer/testnet/tx/9450c133d4a166c94a7812e84dd89722250b0b5c0221945ee589ca3527d787d6) |
| 50a | a hacked council schedules 3.1.0, which drops the instant budget. No auditor approved it | ✅ | [`f4d3e465…`](https://stellar.expert/explorer/testnet/tx/f4d3e465587620e63e52670fea41ef0bda15eacf050b34430d34891e528cd7c2) |
| 50b | 3.1.0 goes live: only A runs it | ✅ | [`ea8ece8a…`](https://stellar.expert/explorer/testnet/tx/ea8ece8a8e8749681d41e55e31be929a845cb5a79a777b1d9771db74c35475c9) |
| 51 | the same on A, whose owner accepts any release | ❌ `PolicyNotViolated` | [`d1b521e3…`](https://stellar.expert/explorer/testnet/tx/d1b521e382ae1d8cda5769c3c7aa369d6576f93266efb92cb750ceeb105236d5) |
| 52 | two council members roll back: A is on 3.0.0 again, at once | ✅ | [`2d589d17…`](https://stellar.expert/explorer/testnet/tx/2d589d17e738dca5d89bd64d8c731c4e6b976a3b6f746aa7e29e50a5898daf6f) |
| 53 | B's owner is tricked into moving to it | ❌ `ReleaseNotApproved` | [`76be3a6e…`](https://stellar.expert/explorer/testnet/tx/76be3a6e45976e5eafb7ba6313f94cb4b4b5efe39e8a1086035e98e0e7c31401) |
| 53a | the full council revokes the evil code for good | ✅ | [`04e7a246…`](https://stellar.expert/explorer/testnet/tx/04e7a24664a6a563c301cb4126b1266d27e2e3d6f4e466337748ba2a91de36b9) |
| 54 | an heir uses a dormancy plan before the owner was silent for 60 seconds | ❌ `txBadMinSeqAgeOrGap` | never entered a ledger |
| 54a | after 60 seconds of silence the plan pays 9997.9983057 XLM to the heir | ✅ | [`8be092dd…`](https://stellar.expert/explorer/testnet/tx/8be092dd106a8144f6411ba3251dbe6fd8c9494b7b1b0b4c16f8c48c10f2b461) |
| 54b | a plan is void once its owner has done anything at all | ❌ `txBadSeq` | never entered a ledger |
| 55 | while contested, the thief queues another payment | ❌ `Contested` | [`dcb3f7b9…`](https://stellar.expert/explorer/testnet/tx/dcb3f7b99eed1a0be51ad3b96aaa8320a15c89c4e1bd7a7cfcdf084c99e1b354) |
| 55a | a thief has the ML-DSA key and queues 900 XLM: two guardians call it off | ✅ | [`e30c8f54…`](https://stellar.expert/explorer/testnet/tx/e30c8f545feaa32df526651e3256adf1e7c53636a3352a5a13d599aac43c0a6f) |
| 55b | the guardians start replacing the stolen key | ✅ | [`468c5580…`](https://stellar.expert/explorer/testnet/tx/468c558094cb3da07ded8f67cd80f94a62187fb8ead1881036a7f10d944cdb24) |
| 55c | the thief, who has both keys, vetoes that. The account is now contested | ✅ | [`a61f58bc…`](https://stellar.expert/explorer/testnet/tx/a61f58bcb67dfcaf31154e6aff134eaf0185d7a0d895c1aede458055a76b4927) |
| 55d | but a stranger may send the money to the haven | ✅ | [`be1017a5…`](https://stellar.expert/explorer/testnet/tx/be1017a525da5feaf4e82295c8c4441b2a4405a24982102bbea084169db2cffd) |
| 56 | the printed break-glass sheet ends the dispute with a new key | ✅ | [`7161b320…`](https://stellar.expert/explorer/testnet/tx/7161b3207b119a6b879f1dbdcd1297029217191e6db5a867a451dbf8e6d98384) |
| 56a | new money arrives, and the thief signs with the stolen ML-DSA key | ❌ `PqKeyMismatch` | [`15be99bd…`](https://stellar.expert/explorer/testnet/tx/15be99bdd8ae13f3283bfd98c20ba150554a8b11fe17bb4f2d42ebde88deab6b) |
| 57 | the owner puts the incident on record | ✅ | [`62e85e72…`](https://stellar.expert/explorer/testnet/tx/62e85e72344693de96667f1810de0e4536aa0dc22d8c06fc88731d20b0e001b5) |
| 57a | the Ed25519 key files a false incident report | ❌ `InsufficientSignature` | [`6edd5455…`](https://stellar.expert/explorer/testnet/tx/6edd5455009fecff90b1475ee463f387d255ec174187025355b998552b2e7e00) |
| 58 | the owner turns on two-key mode. It makes the account safer, so it counts at once | ✅ | [`fe532fc1…`](https://stellar.expert/explorer/testnet/tx/fe532fc18c73026255cf57a7f6f41796f0eb7916ec595caf71586bd415b4f7a8) |
| 58a | the thief, who has the Ed25519 key, quietly takes 1 XLM of the daily budget | ❌ `UseQueue` | [`80c4ca03…`](https://stellar.expert/explorer/testnet/tx/80c4ca035d9818b51aa7906b997ada4f68552f70b6b88de4b7be90964f42161b) |
| 58b | the thief queues 600 XLM. Nobody is watching, and nobody answers | ✅ | [`a778dee5…`](https://stellar.expert/explorer/testnet/tx/a778dee5717abb4e0f4110928b289900edeb38c27de7cc975bf375b5e4d6e698) |
| 58c | the thief confirms their own payment | ❌ `NotAllowedForTier` | [`ecb17037…`](https://stellar.expert/explorer/testnet/tx/ecb170378bd966f1041cd6934e2924875ce2243aa935290785fecdfbbee6345b) |
| 58d | the delay is over and still nobody has stopped the theft, but it can't leave | ❌ `NotConfirmed` | [`289efffb…`](https://stellar.expert/explorer/testnet/tx/289efffbad67a040632bb9ed32e948e5bb5c0b79d984bb3a9eae6f038d7daa0d) |
| 59 | the owner queues 200 XLM | ✅ | [`94a02bef…`](https://stellar.expert/explorer/testnet/tx/94a02befa5b614ab115896b5cf0683bc95ffdb25e92bba3de862a090dc321a86) |
| 59a | a thief who has only the ML-DSA key claims to be the Ed25519 key, and confirms it | ❌ `InsufficientSignature` | [`0e0ed9d2…`](https://stellar.expert/explorer/testnet/tx/0e0ed9d2b34d47f22e3fee9f3fdeb0b0256bb5af493023846d1f08f6e910ce5b) |
| 59b | two guardians confirm the owner's payment | ✅ | [`c7caff04…`](https://stellar.expert/explorer/testnet/tx/c7caff040558b38b5f1b094394ddeae67248bfcd2d80faf60d2c261855379bc1) |
| 59c | the confirmed payment leaves | ✅ | [`76702525…`](https://stellar.expert/explorer/testnet/tx/767025255b987b673a8e954aeaadf6d24c280b53981a87c9b0c6409c3120d5ef) |
| 60 | a thief with BOTH keys turns two-key mode off: it has to wait 14 days | ✅ | [`192ae01d…`](https://stellar.expert/explorer/testnet/tx/192ae01d6aff9a13295cfccd3d32924549167ce630868b0dd01de25e33d87f06) |
| 60a | which leaves the guardians two weeks to call it off | ✅ | [`5989a336…`](https://stellar.expert/explorer/testnet/tx/5989a3369aafb43ab50b0c90778a9abdb4feda657a8df02ac812b97af4d41aff) |
| 61 | an ordinary G… account boards the Lifeboat: one signature, and its money stays where it is | ✅ | [`12b5bb45…`](https://stellar.expert/explorer/testnet/tx/12b5bb4562a1cd7df6385be5b60a174ba1797c0e757a6fc04b6845ad2890ebee) |
| 62 | a stranger tries to move it while nothing is wrong | ❌ `Calm` | [`b9cb24f7…`](https://stellar.expert/explorer/testnet/tx/b9cb24f7fb126f95861cb9ccd90c94c222981ffb40730599dca110085a6c30a6) |
| 63 | SIMULATION: somebody forges an Ed25519 signature, and a canary trips | ✅ | [`51eecf3a…`](https://stellar.expert/explorer/testnet/tx/51eecf3ac1753d7ed3f73250fad4121937bac73fcf023ef91c2b08b6c2c7c6d2) |
| 64 | the owner is asleep. A stranger carries everything to the owner's haven, and earns 0.5% | ✅ | [`a6630324…`](https://stellar.expert/explorer/testnet/tx/a6630324504c2433f537d17f33379ca5347d67d6a4f774f951124b9d309b2b6a) |
| 65 | another ordinary account boards, with a crew of two friends | ✅ | [`113f36e4…`](https://stellar.expert/explorer/testnet/tx/113f36e44cfabc776d4427df7e645833396b847a9c460f07ea61b265a9cca5d7) |
| 65a | it loses its key, and both friends call distress | ✅ | [`531bee7e…`](https://stellar.expert/explorer/testnet/tx/531bee7e9d3346ce5a87edd8956810a784c9d371af0a40218b4fb64d07946b3c) |
| 65b | its money moves to its haven. For a distress call nobody earns anything | ✅ | [`8631f903…`](https://stellar.expert/explorer/testnet/tx/8631f90346c3b3463dc0dae824bff0b05b9a8b4b0c11f580716a25468009a976) |
<!-- proof-v2:end -->

## Deployed contracts

### Version 1

<!-- contracts:start -->
| Contract | ID |
|---|---|
| `quanta-factory` | [`CAYOG47XRDUNGHNQYTPRRCSESUKC4MEUD45QYJDLPBQ7ZCIYLW2G3ACH`](https://stellar.expert/explorer/testnet/contract/CAYOG47XRDUNGHNQYTPRRCSESUKC4MEUD45QYJDLPBQ7ZCIYLW2G3ACH) |
| `quantum-canary` on Ed25519, **real**: nobody knows its key | [`CC45MX6FIAD55IMHJ77YY5U2TPN3FS5V5ZCRHVGCICZMPS4EDKJ7BFEC`](https://stellar.expert/explorer/testnet/contract/CC45MX6FIAD55IMHJ77YY5U2TPN3FS5V5ZCRHVGCICZMPS4EDKJ7BFEC) |
| `quantum-canary` on P-256, **real**: nobody knows its key | [`CD7DC2NEZTWQVLTZFU66HJ5LOFC2SDWJCPZB3QU6VYZYLGFSD4CX2XUA`](https://stellar.expert/explorer/testnet/contract/CD7DC2NEZTWQVLTZFU66HJ5LOFC2SDWJCPZB3QU6VYZYLGFSD4CX2XUA) |
| `mldsa-verifier`, for OpenZeppelin accounts | [`CD7I2TVHL5G6IUUAEZ7GG56ZMB4ESA6VIZNS4G3GEDJAFBRPZBA7UVLG`](https://stellar.expert/explorer/testnet/contract/CD7I2TVHL5G6IUUAEZ7GG56ZMB4ESA6VIZNS4G3GEDJAFBRPZBA7UVLG) |
| `canary-policy`, for OpenZeppelin accounts | [`CANN6JJH7VPPOJTBXYKQQM72IF7XDG3WBIJ535WR3VFTY7HK3T7QNYHK`](https://stellar.expert/explorer/testnet/contract/CANN6JJH7VPPOJTBXYKQQM72IF7XDG3WBIJ535WR3VFTY7HK3T7QNYHK) |
| Example `quanta-account`, now PostQuantum | [`CDJPDDWFDIJ3SUB3RMURU72TD4KIBNIDO3H4TM7Q2GJLLNVM2GXSJXIC`](https://stellar.expert/explorer/testnet/contract/CDJPDDWFDIJ3SUB3RMURU72TD4KIBNIDO3H4TM7Q2GJLLNVM2GXSJXIC) |
| Example OpenZeppelin account that uses both | [`CCG6MQ7WDPX776UD3JENEV2D2AY23FTPK4JLV5IB5NLHOWFWE427BDQ5`](https://stellar.expert/explorer/testnet/contract/CCG6MQ7WDPX776UD3JENEV2D2AY23FTPK4JLV5IB5NLHOWFWE427BDQ5) |
| Demo canary, **SIMULATION**: its key is public | [`CCIT3FUZL2VDHO72YZQRK56AKULAHYD5SLOV5KANAIO2YRFZAY2WPQBX`](https://stellar.expert/explorer/testnet/contract/CCIT3FUZL2VDHO72YZQRK56AKULAHYD5SLOV5KANAIO2YRFZAY2WPQBX) |
| Demo canary on P-256, **SIMULATION**: its key is public | [`CBXAL4VBMHX4FY23NAI3BLSF3ECNBRTKA5BEJZT2GOYCAGKQZI27I4TC`](https://stellar.expert/explorer/testnet/contract/CBXAL4VBMHX4FY23NAI3BLSF3ECNBRTKA5BEJZT2GOYCAGKQZI27I4TC) |
<!-- contracts:end -->

`npm run verify` recomputes both canary keys from their published strings with RFC 9380 (`edwards25519_XMD:SHA-512_ELL2_RO_` and `P256_XMD:SHA-256_SSWU_RO_`) and compares them to the values on chain. The **Canary** page does the same in your browser.

### Version 2

<!-- contracts-v2:start -->
| Contract | ID |
|---|---|
| `quanta-factory-v2` | [`CC4PA4J6PX6C6LDCN4G4DTVP2UNCQFXCUVPUISKPBS5CNGNCQ5PFSASZ`](https://stellar.expert/explorer/testnet/contract/CC4PA4J6PX6C6LDCN4G4DTVP2UNCQFXCUVPUISKPBS5CNGNCQ5PFSASZ) |
| `incident-registry` | [`CATICKOE5HXT2YSEVYU4Z74QGQLKMKK5FNXY4CPQGEEBUSH3UIPFSCMR`](https://stellar.expert/explorer/testnet/contract/CATICKOE5HXT2YSEVYU4Z74QGQLKMKK5FNXY4CPQGEEBUSH3UIPFSCMR) |
| `lifeboat`, for ordinary accounts | [`CC7DYSU5RDR4TXQ6EC6NZZPXLB5KGT6QVPPV6QHQD45UP5VFMCERVPQS`](https://stellar.expert/explorer/testnet/contract/CC7DYSU5RDR4TXQ6EC6NZZPXLB5KGT6QVPPV6QHQD45UP5VFMCERVPQS) |
| Example vault, robbed and rescued | [`CCIYN7TV53DO3FMVI2DUKFSWDKZ327K2VBDR7TKN3AS2CX4PMC46RU74`](https://stellar.expert/explorer/testnet/contract/CCIYN7TV53DO3FMVI2DUKFSWDKZ327K2VBDR7TKN3AS2CX4PMC46RU74) |
| Its haven | [`CCGPPYOFRLA6UUREZ6LCO5QNPFMD3JYOQEBXY6X3MIA3OGKYM5GCZRLU`](https://stellar.expert/explorer/testnet/contract/CCGPPYOFRLA6UUREZ6LCO5QNPFMD3JYOQEBXY6X3MIA3OGKYM5GCZRLU) |
| Example vault in two-key mode | [`CCADN7FWLEVY6OZMFHPE6VLDST3NCYMOBB4ERIFXXOLSEUSW5LJSOMPZ`](https://stellar.expert/explorer/testnet/contract/CCADN7FWLEVY6OZMFHPE6VLDST3NCYMOBB4ERIFXXOLSEUSW5LJSOMPZ) |
| `release-registry` of the **DRILL**, with a council we made up | [`CCYM5WK5IVAG473ATAKK5A32VQVUNIRDFWSZREWX5NECZL6356BQKEKK`](https://stellar.expert/explorer/testnet/contract/CCYM5WK5IVAG473ATAKK5A32VQVUNIRDFWSZREWX5NECZL6356BQKEKK) |
| Account A, follows every release | [`CDDEI477KIRNHLJRSJIL7O6PGXTEWN6TT2X757XGURFWMHBMJB4TEU5U`](https://stellar.expert/explorer/testnet/contract/CDDEI477KIRNHLJRSJIL7O6PGXTEWN6TT2X757XGURFWMHBMJB4TEU5U) |
| Account B, follows with rules | [`CCU2UAPYST22CY2MOOQUKF25JYCYU2CCP2LOU32H63QZXWH2E3OSDEEU`](https://stellar.expert/explorer/testnet/contract/CCU2UAPYST22CY2MOOQUKF25JYCYU2CCP2LOU32H63QZXWH2E3OSDEEU) |
| Account C, pinned | [`CAUVU4RS4D4NSDFV3GW5GH3QJJITN5WPJVPVEGRYLN6M4RYKXA7NCVNQ`](https://stellar.expert/explorer/testnet/contract/CAUVU4RS4D4NSDFV3GW5GH3QJJITN5WPJVPVEGRYLN6M4RYKXA7NCVNQ) |
<!-- contracts-v2:end -->
