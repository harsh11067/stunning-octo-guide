/** The thefts that the lab replays: what happened, and where that is written. */

export interface Incident {
  id: string;
  name: string;
  /** Year and month, or `undefined` for what hasn't happened yet. */
  when?: string;
  /** As reported. Sources disagree by a few per cent. */
  loss: string;
  how: string;
  sources: { name: string; url: string }[];
  /** What stands for what in the replay. */
  replay: string;
  /** Who is attacked without the shield. */
  baseline: string;
  /** The rule that stops it. */
  defense: string;
  /** What this rule doesn't solve. */
  still: string;
}

const OFF = "The same account with its shield off";
const ORDINARY = "An ordinary Stellar account, with one key";

export const INCIDENTS: readonly Incident[] = [
  {
    id: "coincheck",
    name: "Coincheck",
    when: "2018-01",
    loss: "$530 million",
    how: "All NEM of an exchange lay in one hot wallet with a single key. Whoever had the key had everything.",
    sources: [
      { name: "Fortune", url: "https://fortune.com/2018/01/31/coincheck-hack-how/" },
      { name: "Cointelegraph", url: "https://cointelegraph.com/news/coincheck-stolen-534-mln-nem-were-stored-on-low-security-hot-wallet" },
    ],
    replay: "The thief has the Ed25519 key. Nobody watches the account.",
    baseline: ORDINARY,
    defense: "The Ed25519 key alone reaches no new address, at once or later.",
    still: "Whoever steals both keys can pay a new address after a public day, unless someone calls it off.",
  },
  {
    id: "binance",
    name: "Binance",
    when: "2026-10",
    loss: "$6.3 billion",
    how: "Attackers got into the internal service that signs withdrawals, and it signed theirs. Most of the money left within about 20 minutes.",
    sources: [
      { name: "Al Jazeera", url: "https://aljazeera.com/news/2026/10/30/binance-says-6-3bn-stolen-in-biggest-crypto-heist-in-history-what-we-know" },
      { name: "TRM Labs", url: "https://www.trmlabs.com/resources/blog/north-korea-steals-usd-6-36-billion-from-binance-in-the-largest-hack-in-history" },
    ],
    replay: "The service holds the Ed25519 key and signs whatever it is told. The thief is also a customer who has been paid before.",
    baseline: OFF,
    defense: "Payments go only to known addresses, and the account freezes itself once 30% of a day's budget has left.",
    still: "The payments before the freeze are gone, and after a day it can happen again until the key is replaced.",
  },
  {
    id: "bybit",
    name: "Bybit",
    when: "2025-02",
    loss: "$1.46 billion",
    how: "A changed web page showed the signers a routine transfer and gave their hardware wallets something else to sign.",
    sources: [
      { name: "BlockSec", url: "https://blocksec.com/blog/bybit-incident-a-web2-breach-enables-the-largest-crypto-hack-in-history" },
      { name: "The Block", url: "https://www.theblock.co/post/343530/lazarus-appears-to-compromise-safe-developer-machine-in-lead-up-to-1-5-billion-bybit-hack-report" },
    ],
    replay: "The app shows “50 XLM to Alice”. What the owner's ML-DSA key really signs is 900 XLM to the thief. The app also hides the queue, so nobody calls it off.",
    baseline: OFF,
    defense: "A second program, qs-verify, decodes the request itself and has to sign too.",
    still: "It has to run on another device. A person who confirms without reading it is still fooled.",
  },
  {
    id: "bitget",
    name: "Bitget",
    when: "2026-09",
    loss: "$388 million",
    how: "Through a flaw in a third-party security product, attackers reached the withdrawal system and made it approve their transfers. Bitget says that no key was stolen.",
    sources: [
      { name: "BleepingComputer", url: "https://bleepingcomputer.com/news/security/bitget-hacked-via-zero-day-in-third-party-security-products" },
      { name: "TRM Labs", url: "https://www.trmlabs.com/resources/blog/bitget-loses-usd-3516-million-in-hot-wallet-breach-in-likely-north-korea-attack" },
    ],
    replay: "The server says that the withdrawal is approved, and names the owner as the one who approved it. The hot key signs.",
    baseline: OFF,
    defense: "The account keeps the list of known addresses, and an approval counts only with the signature of whoever it names.",
    still: "Payments to addresses that are known already need no second approval.",
  },
  {
    id: "drift",
    name: "Drift",
    when: "2026-04",
    loss: "$285 million",
    how: "Two of five council members had signed admin transactions weeks earlier, without knowing what they were. Durable nonces kept the signatures valid.",
    sources: [
      { name: "BlockSec", url: "https://blocksec.com/blog/drift-protocol-incident-multisig-governance-compromise-via-durable-nonce-exploitation" },
      { name: "CoinDesk", url: "https://www.coindesk.com/tech/2026/04/02/how-a-solana-feature-designed-for-convenience-let-an-attacker-drain-usd270-million-from-drift" },
    ],
    replay: "The owner is talked into signing a payment today. The thief keeps it for later.",
    baseline: `${ORDINARY}. A Stellar transaction without a time limit stays valid until the account sends another one`,
    defense: "No signature for a payment lives longer than two minutes, and the owner can void all of them at once.",
    still: "Within those minutes a signature is a signature. Then the other rules have to hold.",
  },
  {
    id: "ronin",
    name: "Ronin",
    when: "2022-03",
    loss: "$540 million",
    how: "A fake job offer led into the company that ran most of the bridge's validators. With five of nine keys, the thieves signed as the bridge.",
    sources: [
      { name: "The Block", url: "https://www.theblock.co/news/regulation/2022-07-06-how-a-fake-job-offer-took-down-the-worlds-most-popular-crypto-game-156038" },
      { name: "The Hacker News", url: "https://thehackernews.com/2022/07/hackers-used-fake-job-offer-to-hack-and.html" },
    ],
    replay: "The thief has the keys of enough guardians to give the account a new owner. The real owner doesn't notice in time.",
    baseline: OFF,
    defense: "A recovery first brings all money to the haven, and the new key can't loosen anything for 30 days.",
    still: "The haven needs guardians of its own. With the same ones, the thief would go there next.",
  },
  {
    id: "poison",
    name: "Address poisoning",
    when: "2022–2024",
    loss: "$84 million, 6,633 victims",
    how: "Thieves compute addresses with the same first and last characters as one you use, and put them into your history. People copy the wrong one.",
    sources: [
      { name: "USENIX Security 2025", url: "https://www.usenix.org/conference/usenixsecurity25/presentation/tsuchiya" },
      { name: "CyLab", url: "https://cylab.cmu.edu/news/2026/01/07-blockchain-address-poisoning.html" },
    ],
    replay: "Two addresses share their first four and last four characters. The owner copies the wrong one. (We searched for a pair, which takes seconds. Matching a given address takes a thief about four billion tries.)",
    baseline: OFF,
    defense: "A first payment waits a day in public, and the verifier names the address that this one imitates.",
    still: "An owner who waits out the day without a second look pays the thief.",
  },
  {
    id: "drainer",
    name: "Wallet drainers",
    when: "2025",
    loss: "$84 million in a year",
    how: "A website asks for a signature that looks harmless. It is an allowance, and the thief takes the tokens later.",
    sources: [
      { name: "Cointelegraph", url: "https://cointelegraph.com/news/crypto-phishing-losses-fell-83-percent-2025-wallet-drainers" },
      { name: "Scam Sniffer", url: "https://drops.scamsniffer.io/scam-sniffer-2025-crypto-phishing-losses-fall-83-to-84-million/" },
    ],
    replay: "The owner's ML-DSA key signs an allowance for the thief.",
    baseline: OFF,
    defense: "No key can sign an allowance directly, and through the queue only trusted addresses get one, for a week at most.",
    still: "Allowances given before the shield was turned on stay until they run out.",
  },
  {
    id: "redpill",
    name: "Spoofed simulations",
    when: "2025-01",
    loss: "143 ETH in one case",
    how: "The wallet simulated the transaction and showed a small gain. Before the victim signed, the thief had changed the contract behind it.",
    sources: [
      { name: "Scam Sniffer", url: "https://drops.scamsniffer.io/transaction-simulation-spoofing-a-new-threat-in-web3" },
      { name: "BleepingComputer", url: "https://www.bleepingcomputer.com/news/security/new-web3-attack-exploits-transaction-simulations-to-steal-crypto/?web_view=true" },
    ],
    replay: "A market swaps honestly while the wallet simulates, and keeps everything once the owner has signed.",
    baseline: OFF,
    defense: "The owner signs what must arrive. The account compares its real balances afterwards, and undoes everything if they are wrong.",
    still: "Only assets with a budget or a named bound are weighed.",
  },
  {
    id: "agent",
    name: "Talked-round agents",
    when: "2026",
    loss: "$150,000 to $200,000 in one case",
    how: "A message hidden in a post made one AI tell another to send its tokens away. Agents read text from strangers all day.",
    sources: [
      { name: "Cointelegraph", url: "https://cointelegraph.com/news/grok-bankr-wallet-free-nft-prompt-injection" },
      { name: "Princeton, arXiv 2503.16248", url: "https://arxiv.org/html/2503.16248v1" },
    ],
    replay: "Injected text makes the agent pay the thief. Then the thief copies the agent's key file, which holds two keys. One is a trap.",
    baseline: "The same account with its shield off, whose Ed25519 key the agent holds",
    defense: "The agent's key pays one shop, in small sums. Using the planted key ends all hot keys.",
    still: "The planted key has to work once to be believed, so its small limit is the price of the alarm.",
  },
  {
    id: "wrench",
    name: "Wrench attacks",
    when: "2026, first half",
    loss: "$124 million at stake, 52 attacks",
    how: "Somebody at the door forces the owner to sign. The right person uses the right keys.",
    sources: [
      { name: "CertiK", url: "https://www.certik.com/blog/intel3d-wrench-h1-2026" },
      { name: "The Block", url: "https://www.theblock.co/news/business/2026-07-22-crypto-wrench-attacks-persist-total-climbs-52-value-targeted-jumps-tenfold-certik-409418" },
    ],
    replay: "The owner signs whatever the attacker wants, with every key. Friends see the queue and call it off, in both cases.",
    baseline: OFF,
    defense: "Even with every key there is nothing to hand over today, and two friends can call off the rest.",
    still: "This protects money, not people. Someone held for longer than the delay, without friends who look, still loses it.",
  },
  {
    id: "quantum",
    name: "Q-Day",
    loss: "Hasn't happened",
    how: "A quantum computer derives an Ed25519 private key from the public key, which every Stellar account shows in its address.",
    sources: [{ name: "NIST IR 8547", url: "https://csrc.nist.gov/pubs/ir/8547/ipd" }],
    replay: "Nobody can do that today, so the thief is simply given the key. A canary whose key is public, labelled SIMULATION, stands for the first forged signature.",
    baseline: ORDINARY,
    defense: "Once a canary is dead, the account trusts only its ML-DSA key.",
    still: "Canaries help if the first forger takes the bounty. An attacker who stays quiet meets the other rules: no new address for Ed25519 alone.",
  },
];

export const incident = (id: string): Incident => {
  const i = INCIDENTS.find((x) => x.id === id);
  if (!i) throw new Error(`there is no replay called ${id}`);
  return i;
};
