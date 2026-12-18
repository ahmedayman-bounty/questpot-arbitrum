// Proves the exact calls the page makes work: it pulls the ABI out of
// index.html, deploys, opens a pot, then reads it the same way the page does.
const fs = require('fs');
const vm = require('vm');
const { ethers } = require('hardhat');

async function main() {
  const html = fs.readFileSync('index.html', 'utf8');
  const m = html.match(/const ABI = (\[[\s\S]*?\]);/);
  if (!m) throw new Error('ABI block not found in index.html');
  const ABI = vm.runInNewContext('(' + m[1] + ')');
  console.log('ABI entries parsed from index.html:', ABI.length);

  const [poster, hunter] = await ethers.getSigners();
  const T = await ethers.getContractFactory('MockUSDG');
  const token = await T.deploy(); await token.waitForDeployment();
  const Q = await ethers.getContractFactory('QuestPot');
  const pot = await Q.deploy(await token.getAddress()); await pot.waitForDeployment();

  await token.mint(poster.address, 1_000_000_000n);
  await token.connect(poster).approve(await pot.getAddress(), 500_000_000n);
  const dl = (await ethers.provider.getBlock('latest')).timestamp + 30 * 86400;
  await pot.connect(poster).open('audit the escrow contract', 100_000_000n, dl, 500_000_000n);
  await pot.connect(hunter).submit(1, 'https://example.org/reports/escrow.md', 'sha256:9f2b7c41');
  await pot.connect(poster).accept(1, 0);

  const c = new ethers.Contract(await pot.getAddress(), ABI, ethers.provider);
  const count = Number(await c.potsCount());
  const pots = [];
  for (let i = 1; i <= count; i++) {
    const p = await c.pot(i);
    pots.push(p);
  }
  const escrow = pots.reduce((a, p) => a + p.budget, 0n);
  const paid = pots.reduce((a, p) => a + p.paid, 0n);
  console.log('potsCount', count);
  console.log('title', pots[0].title, '| reward', pots[0].reward.toString(), '| budget', pots[0].budget.toString(), '| paid', pots[0].paid.toString());
  console.log('totals escrow', escrow.toString(), 'paid', paid.toString());
  if (count !== 1 || escrow !== 400_000_000n || paid !== 100_000_000n) throw new Error('page read path mismatch');
  console.log('PAGE READ PATH OK');
}
main().catch(e => { console.error(e); process.exit(1); });
