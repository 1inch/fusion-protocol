const { expect, ether, time, timeIncreaseTo } = require('@1inch/solidity-utils');
const { ethers } = require('hardhat');
const { loadFixture } = require('@nomicfoundation/hardhat-network-helpers');
const { expBase } = require('./helpers/utils');

describe('PowerPod share sync', function () {
    const lockDuration = time.duration.days('40');

    async function initContracts() {
        const [owner, delegator, resolver, resolver2] = await ethers.getSigners();

        const TokenPermitMock = await ethers.getContractFactory('ERC20PermitMock');
        const oneInch = await TokenPermitMock.deploy('1inch', '1inch', owner.address, ether('1000'));
        await oneInch.deployed();
        const St1inch = await ethers.getContractFactory('St1inch');
        const st1inch = await St1inch.deploy(oneInch.address, expBase);
        await st1inch.deployed();
        const PowerPod = await ethers.getContractFactory('PowerPod');
        const powerPod = await PowerPod.deploy('PowerPod', 'PP', st1inch.address);
        await powerPod.deployed();

        for (const user of [delegator, resolver, resolver2]) {
            await oneInch.transfer(user.address, ether('100'));
            await oneInch.connect(user).approve(st1inch.address, ether('100'));
        }
        await oneInch.approve(st1inch.address, ether('100'));

        const DelegatedShare = await ethers.getContractFactory('DelegatedShare');
        const shares = [];
        for (const r of [resolver, resolver2]) {
            await st1inch.connect(r).deposit(ether('1'), lockDuration);
            await st1inch.connect(r).addPod(powerPod.address);
            await powerPod.connect(r).functions['register(string,string)']('Share', 'SHR');
            await powerPod.connect(r).delegate(r.address);
            shares.push(await DelegatedShare.attach(await powerPod.registration(r.address)));
        }

        await st1inch.connect(delegator).deposit(ether('10'), lockDuration);
        await st1inch.connect(delegator).addPod(powerPod.address);
        await powerPod.connect(delegator).delegate(resolver.address);

        const MultiFarmingPod = await ethers.getContractFactory('MultiFarmingPod');
        const farm = await MultiFarmingPod.attach(await powerPod.defaultFarms(resolver.address));

        return { owner, delegator, resolver, resolver2, st1inch, powerPod, share: shares[0], share2: shares[1], farm };
    }

    it('should give share pods a 500,000 gas limit', async function () {
        const { powerPod, share } = await loadFixture(initContracts);
        expect(await powerPod.sharePodGasLimit()).to.equal(500_000);
        expect(await share.podCallGasLimit()).to.equal(500_000);
    });

    it('should mint shares equal to the st1INCH balance on delegate', async function () {
        const { delegator, st1inch, share } = await loadFixture(initContracts);
        expect(await share.balanceOf(delegator.address)).to.equal(await st1inch.balanceOf(delegator.address));
    });

    it('should move only dst1INCH on a st1INCH top-up until sync', async function () {
        const { owner, delegator, resolver, st1inch, powerPod, share, farm } = await loadFixture(initContracts);
        const st1inchBefore = await st1inch.balanceOf(delegator.address);
        const dst1inchBefore = await powerPod.balanceOf(resolver.address);
        const sharesBefore = await share.balanceOf(delegator.address);
        const farmSupplyBefore = await farm.totalSupply();

        await st1inch.depositFor(delegator.address, ether('5'));
        const minted = (await st1inch.balanceOf(delegator.address)).sub(st1inchBefore);
        expect(minted).to.be.gt(0);
        expect(await powerPod.balanceOf(resolver.address)).to.equal(dst1inchBefore.add(minted));
        expect(await share.balanceOf(delegator.address)).to.equal(sharesBefore);

        await powerPod.connect(owner).sync(delegator.address, resolver.address);
        expect(await share.balanceOf(delegator.address)).to.equal(await st1inch.balanceOf(delegator.address));
        expect(await farm.totalSupply()).to.equal(farmSupplyBefore.add(minted));
    });

    it('should burn dst1INCH on withdrawal and shares on sync', async function () {
        const { owner, delegator, resolver, st1inch, powerPod, share } = await loadFixture(initContracts);
        await timeIncreaseTo((await st1inch.depositors(delegator.address)).unlockTime);
        await st1inch.connect(delegator).withdraw();

        expect(await st1inch.balanceOf(delegator.address)).to.equal(0);
        expect(await powerPod.balanceOf(resolver.address)).to.equal(await st1inch.balanceOf(resolver.address));
        expect(await share.balanceOf(delegator.address)).to.be.gt(0);

        await powerPod.connect(owner).sync(delegator.address, resolver.address);
        expect(await share.balanceOf(delegator.address)).to.equal(0);
    });

    it('should move the actual share balance on re-delegation', async function () {
        const { delegator, resolver, resolver2, st1inch, powerPod, share, share2 } = await loadFixture(initContracts);
        await st1inch.depositFor(delegator.address, ether('5'));
        const balance = await st1inch.balanceOf(delegator.address);

        await powerPod.connect(delegator).delegate(resolver2.address);
        expect(await share.balanceOf(delegator.address)).to.equal(0);
        expect(await share2.balanceOf(delegator.address)).to.equal(balance);
        expect(await powerPod.balanceOf(resolver.address)).to.equal(await st1inch.balanceOf(resolver.address));
        expect(await powerPod.balanceOf(resolver2.address)).to.equal((await st1inch.balanceOf(resolver2.address)).add(balance));
    });

    it('should clear shares left after a zero-balance re-delegation', async function () {
        const { owner, delegator, resolver, resolver2, st1inch, powerPod, share } = await loadFixture(initContracts);
        await timeIncreaseTo((await st1inch.depositors(delegator.address)).unlockTime);
        await st1inch.connect(delegator).withdraw();
        await powerPod.connect(delegator).delegate(resolver2.address);
        expect(await share.balanceOf(delegator.address)).to.be.gt(0);

        await powerPod.connect(owner).sync(delegator.address, resolver.address);
        expect(await share.balanceOf(delegator.address)).to.equal(0);
    });

    it('should revert sync for an unregistered delegatee', async function () {
        const { owner, delegator, powerPod } = await loadFixture(initContracts);
        await expect(powerPod.sync(delegator.address, owner.address)).to.be.revertedWithCustomError(
            powerPod,
            'NotRegisteredDelegatee',
        );
    });
});
