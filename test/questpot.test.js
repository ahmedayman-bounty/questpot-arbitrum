
const { ethers } = require('hardhat');
const assert = require('node:assert');

const DAY = 24 * 60 * 60;
const usdg = n => BigInt(Math.round(n * 1e6));

async function expectRevert(promise, label) {
  try {
    await promise;
  } catch (e) {
    const msg = (e && (e.shortMessage || e.message)) || '';
    assert.ok(/revert|VM Exception/i.test(msg), `${label}: expected a revert, got: ${msg}`);
    return msg;
  }
  assert.fail(`${label}: expected a revert, but the call succeeded`);
}

describe('QuestPot', () => {
  let token, pot, poster, hunter, stranger, deadline;

  beforeEach(async () => {
    [poster, hunter, stranger] = await ethers.getSigners();
    const T = await ethers.getContractFactory('MockUSDG');
    token = await T.deploy();
    await token.waitForDeployment();
    const Q = await ethers.getContractFactory('QuestPot');
    pot = await Q.deploy(await token.getAddress());
    await pot.waitForDeployment();
    await token.mint(poster.address, usdg(1000));
    await token.mint(hunter.address, usdg(10));
    deadline = (await ethers.provider.getBlock('latest')).timestamp + 30 * DAY;
  });

  async function openPot({ title = 'audit the escrow', reward = usdg(100), escrow = usdg(500), dl } = {}) {
    await token.connect(poster).approve(await pot.getAddress(), escrow);
    await pot.connect(poster).open(title, reward, dl ?? deadline, escrow);
    return await pot.potsCount();
  }

  it('open moves the escrow into the contract and records the pot', async () => {
    const before = await token.balanceOf(poster.address);
    const id = await openPot();
    const after = await token.balanceOf(poster.address);
    assert.equal(before - after, usdg(500));
    assert.equal(await token.balanceOf(await pot.getAddress()), usdg(500));
    const p = await pot.pot(id);
    assert.equal(p.poster, poster.address);
    assert.equal(p.reward, usdg(100));
    assert.equal(p.budget, usdg(500));
    assert.equal(p.paid, 0n);
    assert.equal(p.closed, false);
  });

  it('open refuses an empty title, a zero escrow, a reward above the escrow, and a past deadline', async () => {
    await token.connect(poster).approve(await pot.getAddress(), usdg(500));
    const now = (await ethers.provider.getBlock('latest')).timestamp;
    await expectRevert(pot.connect(poster).open('', usdg(100), deadline, usdg(500)), 'empty title');
    await expectRevert(pot.connect(poster).open('x', usdg(100), deadline, 0n), 'zero escrow');
    await expectRevert(pot.connect(poster).open('x', usdg(600), deadline, usdg(500)), 'reward above escrow');
    await expectRevert(pot.connect(poster).open('x', usdg(100), now - 1, usdg(500)), 'past deadline');
    await expectRevert(pot.connect(poster).open('x', 0n, deadline, usdg(500)), 'zero reward');
  });

  it('accept pays the hunter out of that pot only, and pays a finding once', async () => {
    const id = await openPot();
    await pot.connect(hunter).submit(id, 'https://example.org/r.md', 'sha256:aaa');
    const before = await token.balanceOf(hunter.address);
    await pot.connect(poster).accept(id, 0);
    const after = await token.balanceOf(hunter.address);
    assert.equal(after - before, usdg(100));
    const p = await pot.pot(id);
    assert.equal(p.budget, usdg(400));
    assert.equal(p.paid, usdg(100));
    await expectRevert(pot.connect(poster).accept(id, 0), 'second accept of the same finding');
  });

  it('a stranger cannot accept or close, and the poster cannot accept a finding that does not exist', async () => {
    const id = await openPot();
    await pot.connect(hunter).submit(id, 'u', 'h');
    await expectRevert(pot.connect(stranger).accept(id, 0), 'stranger accept');
    await expectRevert(pot.connect(stranger).close(id), 'stranger close');
    await expectRevert(pot.connect(poster).accept(id, 7), 'missing finding');
  });

  it('one pot cannot spend another pot budget', async () => {
    const a = await openPot({ escrow: usdg(500) });
    const b = await openPot({ title: 'second', escrow: usdg(300) });
    await pot.connect(hunter).submit(a, 'u', 'h');
    await pot.connect(poster).accept(a, 0);
    const pa = await pot.pot(a);
    const pb = await pot.pot(b);
    assert.equal(pa.budget, usdg(400));
    assert.equal(pb.budget, usdg(300), 'the other pot must not move');
    await pot.connect(poster).close(a);
    assert.equal((await pot.pot(b)).budget, usdg(300));
    assert.equal((await pot.pot(a)).budget, 0n);
  });

  it('a pot that runs dry cannot accept another finding', async () => {
    const id = await openPot({ reward: usdg(100), escrow: usdg(150) });
    await pot.connect(hunter).submit(id, 'u1', 'h1');
    await pot.connect(hunter).submit(id, 'u2', 'h2');
    await pot.connect(poster).accept(id, 0);
    await expectRevert(pot.connect(poster).accept(id, 1), 'accept past the budget');
  });

  it('close refunds exactly what is left and only once', async () => {
    const id = await openPot({ reward: usdg(100), escrow: usdg(500) });
    await pot.connect(hunter).submit(id, 'u', 'h');
    await pot.connect(poster).accept(id, 0);
    const before = await token.balanceOf(poster.address);
    await pot.connect(poster).close(id);
    const after = await token.balanceOf(poster.address);
    assert.equal(after - before, usdg(400));
    assert.equal((await pot.pot(id)).closed, true);
    assert.equal((await pot.pot(id)).budget, 0n);
    await expectRevert(pot.connect(poster).close(id), 'second close');
  });

  it('after the deadline no new findings arrive, but an earlier one can still be paid', async () => {
    const id = await openPot({ dl: (await ethers.provider.getBlock('latest')).timestamp + 60 });
    await pot.connect(hunter).submit(id, 'u', 'h');
    await ethers.provider.send('evm_increaseTime', [120]);
    await ethers.provider.send('evm_mine', []);
    await expectRevert(pot.connect(hunter).submit(id, 'u2', 'h2'), 'submit after the deadline');
    await pot.connect(poster).accept(id, 0);
    assert.equal((await pot.pot(id)).paid, usdg(100));
  });

  it('a closed pot takes no findings and an unknown pot does not exist', async () => {
    const id = await openPot();
    await pot.connect(poster).close(id);
    await expectRevert(pot.connect(hunter).submit(id, 'u', 'h'), 'submit to a closed pot');
    await expectRevert(pot.pot(99), 'unknown pot');
  });

  it('the constructor refuses a zero token address', async () => {
    const Q = await ethers.getContractFactory('QuestPot');
    await expectRevert(Q.deploy(ethers.ZeroAddress), 'zero token');
  });

  it('submit refuses an empty uri and a hash already submitted by the same hunter', async () => {
    const id = await openPot();
    await expectRevert(pot.connect(hunter).submit(id, '', 'h1'), 'empty uri');
    await pot.connect(hunter).submit(id, 'u', 'same-hash');
    await expectRevert(pot.connect(hunter).submit(id, 'u2', 'same-hash'), 'duplicate finding');
    await pot.connect(stranger).submit(id, 'u3', 'same-hash'); // another hunter may report the same hash
    assert.equal((await pot.pot(id)).findingCount, 2n);
  });

  it('the deadline is exclusive: a finding at exactly the deadline second is refused', async () => {
    const now = (await ethers.provider.getBlock('latest')).timestamp;
    const dl = now + 3600;
    const id = await openPot({ dl });
    await ethers.provider.send('evm_setNextBlockTimestamp', [dl]);
    await expectRevert(pot.connect(hunter).submit(id, 'u', 'h'), 'submit at the deadline second');
  });

  it('credits what actually arrived when the token takes a fee', async () => {
    const F = await ethers.getContractFactory('FeeToken');
    const fee = await F.deploy();
    await fee.waitForDeployment();
    const Q = await ethers.getContractFactory('QuestPot');
    const p2 = await Q.deploy(await fee.getAddress());
    await p2.waitForDeployment();
    await fee.mint(poster.address, usdg(1000));
    await fee.connect(poster).approve(await p2.getAddress(), usdg(500));
    const dl = (await ethers.provider.getBlock('latest')).timestamp + 30 * DAY;
    await p2.connect(poster).open('fee pot', usdg(100), dl, usdg(500));
    const id = await p2.potsCount();
    const potInfo = await p2.pot(id);
    assert.equal(potInfo.budget, usdg(495), 'budget must be the 99% that arrived, not the 500 asked for');
  });
});
