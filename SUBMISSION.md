# Submission text — Arbitrum Open House São Paulo

questpot is an escrow for bounty money on Arbitrum. A poster opens a pot with a
title, a reward per accepted finding and a deadline, and the reward is pulled
into the contract in the same transaction, so the hunter never has to trust a
promise. Anyone can submit a finding by publishing a hash and a URI; the poster
accepts one at a time and the contract pays it out of that pot's own budget.
Closing a pot refunds exactly what is left of it. It is built for small
protocols and solo security researchers who pay per finding, and the same
pattern fits bug bounties, code-review bounties and grant milestones. Thirteen
tests cover the parts that matter: pots cannot spend each other's escrow, a
finding pays once, a dry pot cannot accept, only the poster can accept or close,
the deadline is exclusive, a duplicate hash cannot be submitted twice by the
same hunter, and the escrow credits what actually arrived rather than what was
asked for. What is not done: the contract is written, tested and compiling but
not yet deployed, there is no demo video, and it has not been audited.
