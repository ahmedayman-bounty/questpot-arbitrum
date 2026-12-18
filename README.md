# questpot on Arbitrum

Escrowed bounty pots, as a Solidity contract on Arbitrum. A poster puts the
reward into the contract before anyone starts work, and the contract pays it out
one accepted finding at a time, out of that pot's own budget only.

This is the Arbitrum build of questpot. The design is the same as the Stellar
port; the escrow, the guards and the per-pot accounting are the same rules.

## Status

- Contract written and compiling: `QuestPot.sol`, 5,640 bytes of bytecode.
- 13 tests, all passing, on a local EVM (`npx hardhat test`).
- Page written and its read path proven against a local deployment.
- Not deployed yet: it needs Arbitrum Sepolia gas, which is the one open item.

## What the contract enforces

- **Pots never share money.** Every payout is checked against that pot's own
  `budget` and decremented in the same call, so a pot that runs dry cannot reach
  another pot's escrow.
- **Closing refunds only what is left** of that pot's own budget.
- **One payment per finding**, and the same hunter cannot submit the same hash
  to a pot twice.
- **The escrow is what actually arrived.** `open` measures the balance delta of
  the transfer rather than trusting the requested amount, so a fee-on-transfer
  token cannot leave a pot advertising money it does not hold. USDG takes no
  fee, so the two are equal in practice.
- **The deadline is exclusive.** No finding arrives at or after it; a finding
  that arrived before it can still be paid.
- **Only the poster** can accept a finding or close a pot.
- A reentrancy lock on every state-changing call, and a constructor that refuses
  a zero token address.

## Layout

```
contracts/QuestPot.sol      the contract
contracts/MockUSDG.sol      test-only 6-decimal ERC-20 standing in for USDG
contracts/FeeToken.sol      test-only 1% fee token, proves the delta accounting
test/questpot.test.js       13 tests over the escrow and the guards
deploy.js                   deploy + run the whole flow, writes deploy.json
scripts/smoke.js            reads the contract the same way the page does
index.html                  the page, reads deploy.json and then the chain
```

## Run it

```bash
npm install
node compile.js          # solc 0.8.28, writes build/*.json
npx hardhat test         # 13 tests, no network
node deploy.js           # needs a funded .deployer.json key on Arbitrum Sepolia
```

`deploy.json` is the page's only configuration: it carries the contract address,
the token address and every transaction hash. The page reads it next to itself,
so a fresh deployment makes the page work with no rebuild. If the Arbitrum
RPC reads fail it falls back to the state recorded in that file and labels it as
a snapshot.

## Not done

- No deployment yet, so no transaction hashes and no live page.
- No demo video.
- No audit. The escrow is small enough to read in one sitting and the tests
  cover the rules above, but nothing here has been reviewed by an outsider.
