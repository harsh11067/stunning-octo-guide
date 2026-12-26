# Proof

Every row is a testnet transaction you can open. The attacks are really submitted, with valid fees and enough resources, and the script only accepts them if they fail on chain with exactly this error. `npm run verify` checks all of it again.

[Version 1](#version-1) · [Version 2](#version-2) · [Deployed contracts](#deployed-contracts)

## Version 1

`npm run demo`, about 2 minutes. The delays are shortened so that it finishes: the guardian delay is 10 ledgers and the hybrid phase 1 ledger. Rows 15 to 17 and 19 to 20 use **simulation** canaries whose keys are public. Nobody has broken Ed25519 or P-256.

<!-- proof:start -->
Run of 2026-12-26 00:08 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 1 | deploy via factory at the predicted address | ✅ | [`62a497ee…`](https://stellar.expert/explorer/testnet/tx/62a497eeda7a89f0c7eccb5715e6179ba2694c11f4d3cac72de138f969de146b) |
| 2 | Classical: Ed25519 spends 10 XLM | ✅ | [`f4b69190…`](https://stellar.expert/explorer/testnet/tx/f4b691902a8bdc71b573b4023638b83bfe4b3fb1d410aaa069780bd366c6b461) |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, both canaries, sunset 2030 | ✅ | [`4f5abe46…`](https://stellar.expert/explorer/testnet/tx/4f5abe4615c603363a4a378cdb30b8da8db650415a9d1fb6c2484daecf14d2d5) |
| 4 | Armed: forged Ed25519 tries to replace the PQ key | ❌ `InsufficientSignature` | [`4e864c13…`](https://stellar.expert/explorer/testnet/tx/4e864c13ecb6343edcbdce87a1059a91cf722a0cb6a977fdeac7551a379e546b) |
| 5 | Armed: Ed25519 spends above its allowance | ❌ `AllowanceExceeded` | [`14c2c40a…`](https://stellar.expert/explorer/testnet/tx/14c2c40a5abda6c7b4f6977125c7ab56750530693c0b2d72324135fdfa33d598) |
| 6 | session key spends 5 XLM within its cap | ✅ | [`f72b1974…`](https://stellar.expert/explorer/testnet/tx/f72b197450a23b2e50fd0e1842368449dee6923d1f5d532c424885efd1741bcc) |
| 6a | add a session key capped at 5 XLM per hour | ✅ | [`94ec3efe…`](https://stellar.expert/explorer/testnet/tx/94ec3efe14a8c81e328e32c46849d8e5b0ef3afa489ee3f67aff96aaa03ccdb1) |
| 7 | session key exceeds its cap | ❌ `SessionCapExceeded` | [`a577e19c…`](https://stellar.expert/explorer/testnet/tx/a577e19c18dafd0a9f1d9b7580f629d5b3ec8ce9a19594798836707e2189ce77) |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | ✅ | [`bca5b217…`](https://stellar.expert/explorer/testnet/tx/bca5b217de7b6846998cdeb4b33e1dc0335aa1f6796743b4c431934ac413a196) |
| 9 | Hybrid: Ed25519 alone tries to spend | ❌ `InsufficientSignature` | [`672d5312…`](https://stellar.expert/explorer/testnet/tx/672d5312649fe51a126edd0b8a8fe67345378fb8339b00e05a55eac656ab3c1b) |
| 9b | Hybrid: Ed25519 + ML-DSA spend | ✅ | [`4e93e6d0…`](https://stellar.expert/explorer/testnet/tx/4e93e6d0fb8ad0fece8d0e34ebaee6d11f5d248bbcdd99a806f23ad8a2168300) |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | ✅ | [`ef063dbc…`](https://stellar.expert/explorer/testnet/tx/ef063dbcd07059884cbbda41832c95a8ca496711c7355d7d958095c965f6d1e9) |
| 11 | the old Ed25519 key signs a fresh transfer | ❌ `NoClassicalKey` | [`6a5d0c2b…`](https://stellar.expert/explorer/testnet/tx/6a5d0c2b883e0d5e5298bb159ab35cd06765004265097661f1831578b290c959) |
| 12 | replay of that exact signed authorization | ❌ `NonceUsed` | [`ea3fae34…`](https://stellar.expert/explorer/testnet/tx/ea3fae346c6c6dcfd47c0cad315499f8cd245b8394a33841b2060a9fd0084f5e) |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | ✅ | [`348f8858…`](https://stellar.expert/explorer/testnet/tx/348f8858cb333ec2798bf1222713bb13a81c310e6f341a7917eaa23d49ceb8d8) |
| 12b | a genuine signature that was never used, after it expired | ❌ `AuthorizationExpired` | [`f40431a0…`](https://stellar.expert/explorer/testnet/tx/f40431a0b63a85137d760b8fca514106494e00883d51902904a338b86e918454) |
| 13a | 2 of 2 post-quantum guardians start a recovery | ✅ | [`a1fd9cfb…`](https://stellar.expert/explorer/testnet/tx/a1fd9cfb33ec8cff8196a28f2d774b661ad5f0dd21ebddf16c1dce020376d73c) |
| 13b | the owner vetoes it | ✅ | [`aeac74bb…`](https://stellar.expert/explorer/testnet/tx/aeac74bb6afd948b23171a2ab05b5687d93cf0ac50c2fe958eb1322378c2f80a) |
| 14 | anyone executes it after the delay | ✅ | [`00396880…`](https://stellar.expert/explorer/testnet/tx/00396880c53c0fe5bb684b0d41364c2db12ad7cd542f288a0b7a175167492e38) |
| 14a | guardians start a second recovery | ✅ | [`a3ee7ba3…`](https://stellar.expert/explorer/testnet/tx/a3ee7ba386c4aaee80b758569e4bfd905e6cd14c879edcc0b7d1b217e6563cad) |
| 14b | executing before the delay has passed | ❌ `RecoveryNotReady` | [`e625137f…`](https://stellar.expert/explorer/testnet/tx/e625137f030a4ea35d8a67ebeddf281f4d3e7e0ee512827493c34f32bbf98557) |
| 14c | the recovered key spends | ✅ | [`d05e7feb…`](https://stellar.expert/explorer/testnet/tx/d05e7feb1fa2d086aaaad482b3857b21d83ba11900b6385307ecedec22bd30c0) |
| 15 | sync_canaries (permissionless) → LOCKDOWN | ✅ | [`f18a608e…`](https://stellar.expert/explorer/testnet/tx/f18a608e2b929d4ecd38f76ee468707de51ae6d127b78351a90c0b5bdf01edd5) |
| 15a | Armed: Ed25519 works while the canary is alive | ✅ | [`5973dcd6…`](https://stellar.expert/explorer/testnet/tx/5973dcd6ac88698fc122082f2e298005e1dee408b27c73258024623068f5e19c) |
| 15b | SIMULATION canary trips and pays its bounty | ✅ | [`e9e0357c…`](https://stellar.expert/explorer/testnet/tx/e9e0357c5ad74d9209c4ab1adfddee1b82896cbc792ee53de7ef1fd859e976eb) |
| 16 | Ed25519 spend after lockdown | ❌ `LockedDown` | [`9e5e1b8a…`](https://stellar.expert/explorer/testnet/tx/9e5e1b8aa8abebf3723b2f0ee8ee95485232dedde6b05ef8d4767a1fe0fc1456) |
| 16b | ML-DSA still controls the account | ✅ | [`83adbd1a…`](https://stellar.expert/explorer/testnet/tx/83adbd1aa2192c7b7e91296b39da0b71fba877d14f37a02902d2c98dbe351f6f) |
| 17 | front-runner submits a copied canary signature | ❌ `InvalidSignature` | [`10bc5524…`](https://stellar.expert/explorer/testnet/tx/10bc55247ab4bddf8ee5f9a8aca25d8653fea7bdda7a1ec8a2c16ab88929d8ed) |
| 18 | the same sheet is used a second time | ❌ `BreakGlassInvalid` | [`9266b334…`](https://stellar.expert/explorer/testnet/tx/9266b334bd18f5f1b2a0200c8d34b389ad164449e7d5494f16bb11c20620b600) |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | ✅ | [`bb52ed58…`](https://stellar.expert/explorer/testnet/tx/bb52ed58f5e75801442812354ae066cd1b365da15d933920c2c80ed58b48088d) |
| 19 | OpenZeppelin account: Ed25519 spends after the trip | ❌ `PostQuantumRequired` | [`682189fa…`](https://stellar.expert/explorer/testnet/tx/682189fa38922df125d8674fb21778993feaacf36b17d638edd52638ba1d9671) |
| 19a | deploy a stock OpenZeppelin account with Ed25519, ML-DSA and the canary policy | ✅ | [`8ca5faf1…`](https://stellar.expert/explorer/testnet/tx/8ca5faf1b68ecdb3f6562bef07e0c712f0f376d6d5e90aab861738601437a9ef) |
| 19b | OpenZeppelin account: Ed25519 spends while the canaries are alive | ✅ | [`89d8aa7e…`](https://stellar.expert/explorer/testnet/tx/89d8aa7e33a15ad05f2a02441a3ecdcef0ae66882aa625d0dc2ed03d4c61e687) |
| 19c | SIMULATION canary on P-256 trips | ✅ | [`84a454ec…`](https://stellar.expert/explorer/testnet/tx/84a454ec285d7af7af711473bd4b24deb9c63efb3256cbaab181e8438a3a46ad) |
| 20 | OpenZeppelin account: ML-DSA still spends | ✅ | [`fd86a25c…`](https://stellar.expert/explorer/testnet/tx/fd86a25c89affafef513966c1679340007b8adcfa076126da6a637e867f8d667) |
<!-- proof:end -->

## Version 2

`npm run demo:v2`, about 8 minutes. A "day" of these accounts lasts 10 or 20 seconds. That setting is part of the account, it is visible on chain, and an account that uses it can never reach the last security stage. The council, the auditor and the bad release are made up for the drill. Row 63 trips a **simulation** canary.

<!-- proof-v2:start -->
Run of 2026-12-26 07:37 UTC.

| # | Step | Outcome on chain | Tx |
|---|---|---|---|
| 35 | a hot account and its cold haven are born in one transaction | ✅ | [`bb1b2de5…`](https://stellar.expert/explorer/testnet/tx/bb1b2de5e7921b2fffde09ef8448eea4f24b5fef4fb428d28bf793308dc16c88) |
| 35a | the Ed25519 key pays 10 XLM at once, from the instant budget of 100 a day | ✅ | [`8e89a322…`](https://stellar.expert/explorer/testnet/tx/8e89a3225c50ffcdbe2e5d93dd55dc179d13d5bc4b6cacfe829e996803fbaf8f) |
| 36 | the thief pays out 101 XLM | ❌ `UseQueue` | [`68b1d6c1…`](https://stellar.expert/explorer/testnet/tx/68b1d6c15d6637b44188a77f9edb6724e9d5919cda024f9013848ed2d155b339) |
| 37 | the thief queues 600 XLM instead, for everyone to see | ✅ | [`8f85ef87…`](https://stellar.expert/explorer/testnet/tx/8f85ef87fb157a38774cbabdcda188d0620c9de8e1f0ac0f59cf8ad7886a1173) |
| 38 | the thief executes it before the delay is over | ❌ `QueueNotReady` | [`7f5d60a2…`](https://stellar.expert/explorer/testnet/tx/7f5d60a2642803ce551f7f78f0f3a250b765947317b5b3d1f0759ef47f43475d) |
| 39 | the owner calls it off with ML-DSA | ✅ | [`4e57e6d2…`](https://stellar.expert/explorer/testnet/tx/4e57e6d24babebdf7591c4310b6dc10ccc0fed229a6c792c5a010066685afbbb) |
| 39a | the thief executes it all the same | ❌ `NotFound` | [`42697508…`](https://stellar.expert/explorer/testnet/tx/4269750898bacd6b15ed1aecfeac86f91fefcf1d04861c8b909dd6240fc78943) |
| 40 | the thief calls off the owner's payment | ❌ `TierTooLow` | [`9fe100c7…`](https://stellar.expert/explorer/testnet/tx/9fe100c744dd2a5b1d5694010e057c3b7c03fde7a85b4d2525948efa3872adf4) |
| 40a | the owner queues 200 XLM | ✅ | [`072a2cf6…`](https://stellar.expert/explorer/testnet/tx/072a2cf6aed59c31ff62725f64981b062275e5fd6d5df5c81b2cfd3a97ff6267) |
| 40b | after the delay anyone can execute the owner's payment | ✅ | [`99005c50…`](https://stellar.expert/explorer/testnet/tx/99005c50353913704af43964178085979686738c17a4614dc09601ea993190f0) |
| 41 | the thief makes themself the haven | ❌ `InsufficientSignature` | [`463523cf…`](https://stellar.expert/explorer/testnet/tx/463523cf334cc1ad8a0ac34fa791796e62c8996df0fa6e52ed39ceb69e3db2d8) |
| 42 | two guardians call it off | ✅ | [`834d29b9…`](https://stellar.expert/explorer/testnet/tx/834d29b9b051e5ab6ef12d69e21ac06318a6ecb2e283f587ba0f5fed0540532b) |
| 42a | a thief with BOTH keys proposes it: it has to wait 14 days | ✅ | [`b0dcd222…`](https://stellar.expert/explorer/testnet/tx/b0dcd222b00942fb502e16a94f5ad8b3c591d9ddda8a340618d07e91729b1667) |
| 43 | the helper moves everything to the haven, the only place it can | ✅ | [`2661e5ac…`](https://stellar.expert/explorer/testnet/tx/2661e5ac98e4a18f1ad22a4cfe9e9563956b1f2ec55c40f4a302c34c5012879a) |
| 44 | a phished ML-DSA signature that was still valid | ❌ `StaleEpoch` | [`e41d8dfa…`](https://stellar.expert/explorer/testnet/tx/e41d8dfad7b1486f6c3171a4af0f06d3219d532859179102a7665439b71554ec) |
| 44a | the owner voids every signature made so far | ✅ | [`6f684d2d…`](https://stellar.expert/explorer/testnet/tx/6f684d2d9cbc30cf641ffb57270f3501b9a1dbf70e0833dd3a578f7f8e78132d) |
| 45 | a wallet is tricked into signing for a whole day | ❌ `ValidityTooLong` | [`d428e126…`](https://stellar.expert/explorer/testnet/tx/d428e12601ba4e5df91e30be26a9d3373b97e6c18bf06135033d67a5ad9a0bc4) |
| 45a | a genuine ML-DSA signature, seconds after it expired | ❌ `SignatureExpired` | [`255f2432…`](https://stellar.expert/explorer/testnet/tx/255f243212ba1aacfe33e0ccb6eec3eee790cc2240eb66d51fba1da188910fcf) |
| 46 | the helper tries to pay itself | ❌ `InvalidSignature` | [`6b6392f9…`](https://stellar.expert/explorer/testnet/tx/6b6392f9c659da887300868b9be952fb98b79dd1cddd9a7ebff387670786e19f) |
| 47 | the thief pays from a frozen account | ❌ `Frozen` | [`0b9f600e…`](https://stellar.expert/explorer/testnet/tx/0b9f600ebdc67567b379cf34e9a6bc816edc43e08cc05e95a42911c2a86f96c5) |
| 47a | one guardian freezes the account | ✅ | [`442a15a6…`](https://stellar.expert/explorer/testnet/tx/442a15a6eeed21f887b358dbe723a7778249e5ba0831ac4b7f9eef7ce6a6900e) |
| 48 | the freeze ends by itself, and the owner pays | ✅ | [`60e2eeac…`](https://stellar.expert/explorer/testnet/tx/60e2eeac8623a491fd205c62192432799a5358f63cf234882a6d3fad58b8151b) |
| 49 | 2.1.0 goes live: the followers A and B switch in one ledger, pinned C doesn't | ✅ | [`70e5e870…`](https://stellar.expert/explorer/testnet/tx/70e5e87082d3a494ea53e6c0c068da47d4cdcf5a2ab7cf9fae62192636b1701d) |
| 49a | a release registry whose council is three post-quantum accounts | ✅ | [`ce9a45c0…`](https://stellar.expert/explorer/testnet/tx/ce9a45c0038ebbcc1e86a76857cb707d16910da79d9c5c454ec4cd5742bfecee) |
| 49b | release 2.1.0 is audited, soaked on the canary ring, and scheduled with 14 days' notice | ✅ | [`84a42e8c…`](https://stellar.expert/explorer/testnet/tx/84a42e8c935f535e95278529eeb83ed26bbd6429f9b630c1343551cb793fba6e) |
| 50 | anyone has the strict account B pin itself in time | ✅ | [`761f951e…`](https://stellar.expert/explorer/testnet/tx/761f951e5f4cbc2a2e28f24565b97e985384f7ebe8e402065d12338a4f5bc131) |
| 50a | a hacked council schedules 2.2.0, which drops the instant budget. No auditor approved it | ✅ | [`e5ab9829…`](https://stellar.expert/explorer/testnet/tx/e5ab98290c1652304217ac9f15d7b493e7e5167f9785249aca1958656f152989) |
| 50b | 2.2.0 goes live: only A runs it | ✅ | [`db2b3aec…`](https://stellar.expert/explorer/testnet/tx/db2b3aec4ab12fffa0ad4a926785fe6eefe36ba5e8accf08ef2a695599bb9007) |
| 51 | the same on A, whose owner accepts any release | ❌ `PolicyNotViolated` | [`a6afcb7f…`](https://stellar.expert/explorer/testnet/tx/a6afcb7fe46b5f42dbb3be6d9562b20c3f3cddebadd18c0329518d7ee401992f) |
| 52 | two council members roll back: A is on 2.1.0 again, at once | ✅ | [`a5b01db5…`](https://stellar.expert/explorer/testnet/tx/a5b01db57f7d41d37d683942a7a1b4e68788c28b1c28b3fa3b38e99ebb423929) |
| 53 | B's owner is tricked into moving to it | ❌ `ReleaseNotApproved` | [`6905b01a…`](https://stellar.expert/explorer/testnet/tx/6905b01a21a92e2428495241085f7f0bf6e0184b9d1846e40ebf8180a0e1159d) |
| 53a | the full council revokes the evil code for good | ✅ | [`eea5edab…`](https://stellar.expert/explorer/testnet/tx/eea5edabd5c47bf5a69af375100b8d10e3dea702bfcde1bff15b9ae18212488f) |
| 54 | an heir uses a dormancy plan before the owner was silent for 60 seconds | ❌ `txBadMinSeqAgeOrGap` | never entered a ledger |
| 54a | after 60 seconds of silence the plan pays 9997.9983057 XLM to the heir | ✅ | [`6965e1f8…`](https://stellar.expert/explorer/testnet/tx/6965e1f80e968520098f8248e8fc2d2f010f475abd9f5c4e0fdb14ce8131a1df) |
| 54b | a plan is void once its owner has done anything at all | ❌ `txBadSeq` | never entered a ledger |
| 55 | while contested, the thief queues another payment | ❌ `Contested` | [`3591fa5c…`](https://stellar.expert/explorer/testnet/tx/3591fa5c60f801801497491dc1190975fa796243102727f460bb19f90f49f6b6) |
| 55a | a thief has the ML-DSA key and queues 900 XLM: two guardians call it off | ✅ | [`0f7fc883…`](https://stellar.expert/explorer/testnet/tx/0f7fc88366825bd845c339576d0a3745b5b19db65af43f1edda00d0aea0f9ec6) |
| 55b | the guardians start replacing the stolen key | ✅ | [`3b758863…`](https://stellar.expert/explorer/testnet/tx/3b7588633c924730836ab23eac23bf849ffa4e3a9bf6b00c2187418165b4475e) |
| 55c | the thief, who has both keys, vetoes that. The account is now contested | ✅ | [`bc88a11a…`](https://stellar.expert/explorer/testnet/tx/bc88a11a0de8a8208e450083021d4c442183f078e4a62ea988451c504afdda3d) |
| 55d | but a stranger may send the money to the haven | ✅ | [`acda5569…`](https://stellar.expert/explorer/testnet/tx/acda5569d5958858a953da9e3d43b1b92f768da42c63aa410e1abe910ad96877) |
| 56 | the printed break-glass sheet ends the dispute with a new key | ✅ | [`8859e683…`](https://stellar.expert/explorer/testnet/tx/8859e683b4c66f9891b34dec56ea28d1fa4b87725b9a6447a51c151595bf51c6) |
| 56a | new money arrives, and the thief signs with the stolen ML-DSA key | ❌ `PqKeyMismatch` | [`e31f43dd…`](https://stellar.expert/explorer/testnet/tx/e31f43dd3eac6645471510656b46a09a8ce84b84d9a0ea0fabdad031f5ff8b3f) |
| 57 | the owner puts the incident on record | ✅ | [`26e1f579…`](https://stellar.expert/explorer/testnet/tx/26e1f5794351f35a20b2f412b344975b7b2373b1ae9e95738bcad0376bc3193f) |
| 57a | the Ed25519 key files a false incident report | ❌ `InsufficientSignature` | [`b3d8d040…`](https://stellar.expert/explorer/testnet/tx/b3d8d0402d04203f3ec80624c3fa9aaedbddac0c5bc0ddb8f93018bf5af175ec) |
| 58 | the owner turns on two-key mode. It makes the account safer, so it counts at once | ✅ | [`b817124c…`](https://stellar.expert/explorer/testnet/tx/b817124c998a4fba77912ad012f09a8058088866e5b8bac4ca83288c95ab3dcb) |
| 58a | the thief, who has the Ed25519 key, quietly takes 1 XLM of the daily budget | ❌ `UseQueue` | [`ce6efb07…`](https://stellar.expert/explorer/testnet/tx/ce6efb07a15ff5aadd57292ea695ba5a7f06d6867199b88075b87ee50ea90e1e) |
| 58b | the thief queues 600 XLM. Nobody is watching, and nobody answers | ✅ | [`ccac103e…`](https://stellar.expert/explorer/testnet/tx/ccac103e421d86e214b5ef2c9df2b784a82ba1a21218aced75dedb52d23f2c4f) |
| 58c | the thief confirms their own payment | ❌ `NotAllowedForTier` | [`85034362…`](https://stellar.expert/explorer/testnet/tx/8503436207a702dfd85314136590d2197565b8fe3dc7c66a6baa94bb9a034d8d) |
| 58d | the delay is over and still nobody has stopped the theft, but it can't leave | ❌ `NotConfirmed` | [`58083717…`](https://stellar.expert/explorer/testnet/tx/58083717d0b4366d935c66a19b1ec310fb0429452bb83e621f97f852611c6706) |
| 59 | the owner queues 200 XLM | ✅ | [`71d574c9…`](https://stellar.expert/explorer/testnet/tx/71d574c987e97cfb0e4d081d022dab30f057f667992c14e360cbee1347aa09a4) |
| 59a | a thief who has only the ML-DSA key claims to be the Ed25519 key, and confirms it | ❌ `InsufficientSignature` | [`1e89d91d…`](https://stellar.expert/explorer/testnet/tx/1e89d91d47463e2d254adbe4b5c548d257702048dd54aacc9320ad90def6e682) |
| 59b | two guardians confirm the owner's payment | ✅ | [`118d3a15…`](https://stellar.expert/explorer/testnet/tx/118d3a1572171de83e7e75ee5e328039ce4167f51b655323d93ce06f8b42fa89) |
| 59c | the confirmed payment leaves | ✅ | [`e316e02b…`](https://stellar.expert/explorer/testnet/tx/e316e02bd8f54d582c6a04c73eb8b14f8c3a51e90d418e7f6146c05186550431) |
| 60 | a thief with BOTH keys turns two-key mode off: it has to wait 14 days | ✅ | [`eb263e31…`](https://stellar.expert/explorer/testnet/tx/eb263e312282b3633d9fd81ee1c9bfaf612ae188db0271b30eb1501ca3bffbf1) |
| 60a | which leaves the guardians two weeks to call it off | ✅ | [`e7715940…`](https://stellar.expert/explorer/testnet/tx/e7715940562f939981f497f9e0f2070884450c74df886b539c80cc35e7e30115) |
| 61 | an ordinary G… account boards the Lifeboat: one signature, and its money stays where it is | ✅ | [`f9fd099f…`](https://stellar.expert/explorer/testnet/tx/f9fd099fd411723c383fc8e8e2240cb50e4274cfeecdab78c1f69a1e866e81fe) |
| 62 | a stranger tries to move it while nothing is wrong | ❌ `Calm` | [`0864e70a…`](https://stellar.expert/explorer/testnet/tx/0864e70a076f385ca31319ae3a288bafe9e28f7897f52f000045e5d0d31f3a85) |
| 63 | SIMULATION: somebody forges an Ed25519 signature, and a canary trips | ✅ | [`de1df628…`](https://stellar.expert/explorer/testnet/tx/de1df6287d5dc63d96a2966b1b67ee3c6372f36ab49e8c95d42c34e236633b2a) |
| 64 | the owner is asleep. A stranger carries everything to the owner's haven, and earns 0.5% | ✅ | [`7b39b2f1…`](https://stellar.expert/explorer/testnet/tx/7b39b2f1a6f1fdbc1da07d25bb1e03493bfda6c9741c9494f73ad2ebb32fcf65) |
| 65 | another ordinary account boards, with a crew of two friends | ✅ | [`140bcab7…`](https://stellar.expert/explorer/testnet/tx/140bcab7563d767de3150d870551288c800c5c74c6d6fa978c2770045739ecfd) |
| 65a | it loses its key, and both friends call distress | ✅ | [`baf2b575…`](https://stellar.expert/explorer/testnet/tx/baf2b57562f057de89125b7281d7e71b9ac5158f66acf16d94979ddb7edc911a) |
| 65b | its money moves to its haven. For a distress call nobody earns anything | ✅ | [`83242ad8…`](https://stellar.expert/explorer/testnet/tx/83242ad829417c479cea2740560eff9c9edf7e2d874cb3dedfa14f471a5118c9) |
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
| Example `quanta-account`, now PostQuantum | [`CAGFQFFZ4FIGNUPYNCH624MPRLLC35QHYF64XYK7A7CLOJQ4OEBLTYYV`](https://stellar.expert/explorer/testnet/contract/CAGFQFFZ4FIGNUPYNCH624MPRLLC35QHYF64XYK7A7CLOJQ4OEBLTYYV) |
| Example OpenZeppelin account that uses both | [`CDMLGRSJABJQXOOTGAJYZZZO3ST6R62JRV36TN3ANKQ7LYDWTIWVTBER`](https://stellar.expert/explorer/testnet/contract/CDMLGRSJABJQXOOTGAJYZZZO3ST6R62JRV36TN3ANKQ7LYDWTIWVTBER) |
| Demo canary, **SIMULATION**: its key is public | [`CCVLSSHHFU2Y2W2KPOU6TUWYW4L3XSCJ5LK7HQTVYUE4FQWAA5T4CDTH`](https://stellar.expert/explorer/testnet/contract/CCVLSSHHFU2Y2W2KPOU6TUWYW4L3XSCJ5LK7HQTVYUE4FQWAA5T4CDTH) |
| Demo canary on P-256, **SIMULATION**: its key is public | [`CAQ2DRXD6MQ6YH4EOI2OGHOPRPWEXJRFF3ZCL5Y4LNKDTZOWFIGATLIN`](https://stellar.expert/explorer/testnet/contract/CAQ2DRXD6MQ6YH4EOI2OGHOPRPWEXJRFF3ZCL5Y4LNKDTZOWFIGATLIN) |
<!-- contracts:end -->

`npm run verify` recomputes both canary keys from their published strings with RFC 9380 (`edwards25519_XMD:SHA-512_ELL2_RO_` and `P256_XMD:SHA-256_SSWU_RO_`) and compares them to the values on chain. The **Canary** page does the same in your browser.

### Version 2

<!-- contracts-v2:start -->
| Contract | ID |
|---|---|
| `quanta-factory-v2` | [`CAPT3EAZAFGVEK5NSKEHAVGHYVYZEXVUP6D7TO2JS52LOJAJR7ZYRGB2`](https://stellar.expert/explorer/testnet/contract/CAPT3EAZAFGVEK5NSKEHAVGHYVYZEXVUP6D7TO2JS52LOJAJR7ZYRGB2) |
| `incident-registry` | [`CD5DJSTMCNGDNY4IYOYE2RZK4Y2HW2YUXYZTD4EAIHPHOLBPGWJFIFGJ`](https://stellar.expert/explorer/testnet/contract/CD5DJSTMCNGDNY4IYOYE2RZK4Y2HW2YUXYZTD4EAIHPHOLBPGWJFIFGJ) |
| `lifeboat`, for ordinary accounts | [`CDCECNF2PKITIXLV5YBOPKO2SCV3F3UIC7JQJC37XEJIB6GXKVDMIXEQ`](https://stellar.expert/explorer/testnet/contract/CDCECNF2PKITIXLV5YBOPKO2SCV3F3UIC7JQJC37XEJIB6GXKVDMIXEQ) |
| Example vault, robbed and rescued | [`CA3UWYKLZRVGL5XABWLGMTMQ5OS23CYPTDIL2FB5R3XLPL7APROVXZR7`](https://stellar.expert/explorer/testnet/contract/CA3UWYKLZRVGL5XABWLGMTMQ5OS23CYPTDIL2FB5R3XLPL7APROVXZR7) |
| Its haven | [`CCG65MMLKHHPV5AFXPXJE46NX2JK5A5WN7IC43Q2O4NO6GKFEXYTJBCS`](https://stellar.expert/explorer/testnet/contract/CCG65MMLKHHPV5AFXPXJE46NX2JK5A5WN7IC43Q2O4NO6GKFEXYTJBCS) |
| Example vault in two-key mode | [`CCOI4CP7VHGWOZFQG3E2KFWIVZINBLDAVFS3TD53ROT7D4GE64Y4GMHH`](https://stellar.expert/explorer/testnet/contract/CCOI4CP7VHGWOZFQG3E2KFWIVZINBLDAVFS3TD53ROT7D4GE64Y4GMHH) |
| `release-registry` of the **DRILL**, with a council we made up | [`CCN3MJXOWI52YJLSFMTHOSPFWF4D7BCL4KDR7VGHPMV4VPBAK2ZOIMH6`](https://stellar.expert/explorer/testnet/contract/CCN3MJXOWI52YJLSFMTHOSPFWF4D7BCL4KDR7VGHPMV4VPBAK2ZOIMH6) |
| Account A, follows every release | [`CAGY42Q2NX65YYLGTLHJRDD4P2J6PH44QPIS56TZKAYNZF2HV5PA3CCX`](https://stellar.expert/explorer/testnet/contract/CAGY42Q2NX65YYLGTLHJRDD4P2J6PH44QPIS56TZKAYNZF2HV5PA3CCX) |
| Account B, follows with rules | [`CBWLFFSJJP4VVGXJQJETYFMNSBTVXBSITQU45AG375SU5M3X43QAFVOM`](https://stellar.expert/explorer/testnet/contract/CBWLFFSJJP4VVGXJQJETYFMNSBTVXBSITQU45AG375SU5M3X43QAFVOM) |
| Account C, pinned | [`CB4R6LVS7EQG6KIU27LD5JZ7RNYED2B2CKSXW52B26TLISLMYCCN262L`](https://stellar.expert/explorer/testnet/contract/CB4R6LVS7EQG6KIU27LD5JZ7RNYED2B2CKSXW52B26TLISLMYCCN262L) |
<!-- contracts-v2:end -->
