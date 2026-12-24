export const PHASES = [
  { name: "Classical", title: "One key, and it is exposed", body: "This is every classic Stellar account today. A single Ed25519 key signs everything.", spend: "Ed25519", admin: "Ed25519", loss: "Takes everything" },
  { name: "Armed", title: "A second key, waiting", body: "The hash of your ML-DSA key is on-chain. Your wallet feels the same, but nobody can replace your keys without it.", spend: "Ed25519, up to your allowance", admin: "Ed25519 and ML-DSA", loss: "Spends the allowance until lockdown" },
  { name: "Hybrid", title: "Both must sign", body: "Every spend needs both keys. The account stays safe as long as either algorithm holds.", spend: "Ed25519 and ML-DSA", admin: "Ed25519 and ML-DSA", loss: "Does nothing alone" },
  { name: "Post-quantum", title: "The old key is gone", body: "The Ed25519 key is deleted from the account. Replaying it fails.", spend: "ML-DSA", admin: "ML-DSA", loss: "Does nothing" },
] as const;

export const STEPS: [string, string][] = [
  ["Scan", "See what your G address exposes."],
  ["Genesis", "Create an ML-DSA-65 key with your passkey or a password. Print the recovery sheet."],
  ["Arm", "One transaction deploys the account, commits the key hash and subscribes to both canaries."],
  ["Move", "Transfer balances to the new contract account. Anything blocked is listed with a fix."],
  ["Live", "Keep spending as usual, inside your cap."],
  ["Switch", "Finish when you choose, or let the canary lock the old key out for you."],
];
