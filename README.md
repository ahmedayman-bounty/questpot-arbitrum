# questpot on Arbitrum

Escrowed bounty pots, as a Solidity contract on Arbitrum. A poster puts the
reward into the contract before anyone starts work, and the contract pays it out
one accepted finding at a time, out of that pot's own budget only.

This is the Arbitrum build of questpot. The design is the same as the Stellar
port; the escrow, the guards and the per-pot accounting are the same rules.

## Live on Arbitrum Sepolia

- QuestPot: `0x4748112bd5cf601e6B026B40e0762ebB530727aF`
- Payout token: `0x2f7Ba5A74fE16d836daA160B60E3eFbAeb9d8D8B`, a 6-decimal test
  ERC-20 that stands in for Paxos USDG, which is not deployed on Sepolia. On
  Arbitrum One the same contract takes the real USDG address in its constructor.
- Page: https://questpot-arbitrum.pages.dev/ — reads the contract over the
  Arbitrum Sepolia RPC on load and renders what it finds.

Six transactions ran the whole thing end to end:

| Step | Transaction |
| --- | --- |
| Deploy QuestPot | `0x5985ea192a8dc68206c9095f1b14a3fcec47c24bbdc811dd92903606664994d6` |
| Open pot 1, 500 escrowed | `0x83f182e7844423f507220c5a4c4271e19ff4186ab08ea271598739d3e21d1433` |
| Hunter submits finding 0 | `0xb7f5ac202662c80c79161d6a607e41fe5ca5f78810254f059a0de897deb51685` |
| Poster accepts, hunter paid 100 | `0xbff02c413463824424e89ed5ed31b189c5a832b154785a562afb2b2a445d5ed8` |
| Open pot 2, 300 escrowed | `0xb9c8cd05c3af23bd06275bd02fdaec701429171caf8e1bee80d6b6a6438341ea` |
| Close pot 2, remainder refunded | `0xa21c84d886f63d11270273fa905f23f6ddb7fca0c350787288575b15b921ff9e` |

After that run pot 1 reads 400 of budget left and 100 paid, and pot 2 reads
nothing. `deploy.json` holds the same facts in machine readable form, and it is
what the page reads.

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
node deploy.js           # needs a funded deployer key on Arbitrum Sepolia
```

The page reads `deploy.json` next to itself for the contract address, the token
and the transaction list, then reads the chain. With no deploy.json it says so
plainly; if the RPC is unreachable it falls back to the state recorded in that
file and labels it as a snapshot rather than showing stale numbers as live.

## Not done

- No audit. The escrow is small enough to read in one sitting and the tests
  cover the rules above, but nothing here has been reviewed by an outsider.
- The deployed payout token is a test ERC-20, not real USDG. Real USDG exists on
  Arbitrum One, and the contract takes any ERC-20 address in its constructor.
- The deployer is a throwaway testnet wallet funded by a public faucet. Its key
  is not in this repo and never will be.
- No demo video.
