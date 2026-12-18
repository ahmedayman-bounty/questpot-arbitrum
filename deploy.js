// Deploy QuestPot + test USDG on Arbitrum Sepolia and run the whole flow once.
// Usage: node deploy.js
const { ethers } = require('ethers');
const fs = require('fs');
const RPC = process.env.RPC || 'https://sepolia-rollup.arbitrum.io/rpc';

async function main() {
  const dep = JSON.parse(fs.readFileSync('.deployer.json', 'utf8'));
  const provider = new ethers.JsonRpcProvider(RPC, { chainId: 421614, name: 'arbitrum-sepolia' });
  const poster = new ethers.Wallet(dep.privateKey, provider);

  let state = {};
  if (fs.existsSync('deploy.json')) state = JSON.parse(fs.readFileSync('deploy.json', 'utf8'));

  const bal = await provider.getBalance(poster.address);
  console.log('poster', poster.address, 'ETH', ethers.formatEther(bal));
  if (bal === 0n) { console.error('NO ETH: fund', poster.address, 'on Arbitrum Sepolia'); process.exit(2); }

  const hunterKey = state.hunterKey || ethers.Wallet.createRandom().privateKey;
  const hunter = new ethers.Wallet(hunterKey, provider);

  const load = n => JSON.parse(fs.readFileSync('build/' + n + '.json', 'utf8'));
  // deploy.json is public: it is what the page reads. No key material goes in it.
  // The hunter's signing key lives in .hunter.json, which .gitignore excludes.
  fs.writeFileSync('.hunter.json', JSON.stringify({ address: hunter.address, privateKey: hunterKey }, null, 2));
  const save = () => fs.writeFileSync('deploy.json', JSON.stringify({ ...state, hunter: hunter.address, poster: poster.address, chainId: 421614, rpc: RPC }, null, 2));
  save();

  const txs = [];

  if (!state.token) {
    const T = load('MockUSDG');
    const c = await new ethers.ContractFactory(T.abi, T.bytecode, poster).deploy();
    await c.waitForDeployment();
    state.token = await c.getAddress();
    txs.push({ step: 'deploy test USDG (6 decimals, stands in for Paxos USDG on Sepolia)', tx: c.deploymentTransaction().hash, address: state.token });
    save();
    console.log('token', state.token);
  }

  const token = new ethers.Contract(state.token, load('MockUSDG').abi, poster);
  if (!state.minted) {
    const m1 = await (await token.mint(poster.address, 1_000_000_000n)).wait(); // 1000.000000
    const m2 = await (await token.mint(hunter.address, 10_000_000n)).wait();    // 10.000000
    txs.push({ step: 'mint 1000 test USDG to the poster', tx: m1.hash });
    txs.push({ step: 'mint 10 test USDG to the hunter', tx: m2.hash });
    state.minted = true; save();
  }

  if (!state.contract) {
    const Q = load('QuestPot');
    const c = await new ethers.ContractFactory(Q.abi, Q.bytecode, poster).deploy(state.token);
    await c.waitForDeployment();
    state.contract = await c.getAddress();
    txs.push({ step: 'deploy QuestPot', tx: c.deploymentTransaction().hash, address: state.contract });
    save();
    console.log('questpot', state.contract);
  }

  // The hunter submits a finding, which is a transaction, so it needs a little
  // testnet gas of its own.
  if (!state.fundedHunter) {
    const hb = await provider.getBalance(hunter.address);
    if (hb < ethers.parseEther('0.0005')) {
      const t = await (await poster.sendTransaction({ to: hunter.address, value: ethers.parseEther('0.001') })).wait();
      txs.push({ step: 'fund the hunter with 0.001 testnet ETH for its own transactions', tx: t.hash });
    }
    state.fundedHunter = true; save();
  }

  const q = new ethers.Contract(state.contract, load('QuestPot').abi, poster);
  const qh = q.connect(hunter);

  if (!state.pot1) {
    await (await token.approve(state.contract, 500_000_000n)).wait(); // 500 USDG
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 30 * 24 * 3600);
    const r = await (await q.open('audit the escrow contract', 100_000_000n, deadline, 500_000_000n)).wait();
    const id = await q.potsCount();
    txs.push({ step: 'open pot 1 with 500 test USDG escrowed', tx: r.hash, pot: id.toString() });
    state.pot1 = id.toString(); save();
  }

  const potId = BigInt(state.pot1);
  if (!state.finding1) {
    const r = await (await qh.submit(potId, 'https://example.org/reports/escrow.md', 'sha256:9f2b7c41')).wait();
    txs.push({ step: 'hunter submits finding 0', tx: r.hash });
    state.finding1 = '0'; save();
  }

  if (!state.accepted1) {
    const before = await token.balanceOf(hunter.address);
    const r = await (await q.accept(potId, 0)).wait();
    const after = await token.balanceOf(hunter.address);
    txs.push({ step: 'poster accepts, hunter paid 100 test USDG', tx: r.hash, hunterDelta: (after - before).toString() });
    state.accepted1 = true; save();
  }

  if (!state.pot2) {
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 30 * 24 * 3600);
    await (await token.approve(state.contract, 300_000_000n)).wait();
    const r = await (await q.open('second pot, will be closed', 50_000_000n, deadline, 300_000_000n)).wait();
    const id2 = await q.potsCount();
    txs.push({ step: 'open pot 2 with 300 test USDG escrowed', tx: r.hash, pot: id2.toString() });
    state.pot2 = id2.toString(); save();
  }

  if (!state.closed2) {
    const r = await (await q.close(BigInt(state.pot2))).wait();
    txs.push({ step: 'close pot 2, remainder refunded to the poster', tx: r.hash });
    state.closed2 = true; save();
  }

  const p1 = await q.pot(potId);
  state.stateAfter = { pot1: { poster: p1.poster, title: p1.title, reward: p1.reward.toString(), budget: p1.budget.toString(), paid: p1.paid.toString(), findings: Number(p1.findingCount), closed: p1.closed } };
  state.txs = txs;
  save();

  console.log(JSON.stringify({ contract: state.contract, token: state.token, txs, stateAfter: state.stateAfter }, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
