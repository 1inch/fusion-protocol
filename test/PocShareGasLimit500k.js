const { expect, ether, time, timeIncreaseTo, constants } = require('@1inch/solidity-utils');
const { ethers, network } = require('hardhat');
const { expBase } = require('./helpers/utils');

// PoC: the mainnet PowerPod code with _SHARE_POD_GAS_LIMIT = 500_000.
// St1inch calls PowerPod with 500_000 gas per balance update, and ERC20Pods only calls a share pod
// when the whole limit is still available, so PowerPod's update always reverts and St1inch ignores it.
describe('PoC: PowerPod with a 500,000 share pod gas limit', function () {
    const lockDuration = time.duration.days('40');

    async function setup() {
        const [owner, delegator, resolver] = await ethers.getSigners();
        const Token = await ethers.getContractFactory('ERC20PermitMock');
        const oneInch = await Token.deploy('1inch', '1inch', owner.address, ether('1000'));
        await oneInch.deployed();
        const st1inch = await (await ethers.getContractFactory('St1inch')).deploy(oneInch.address, expBase);
        await st1inch.deployed();
        const powerPod = await (await ethers.getContractFactory('PowerPod')).deploy('PowerPod', 'PP', st1inch.address);
        await powerPod.deployed();

        for (const user of [delegator, resolver]) {
            await oneInch.transfer(user.address, ether('100'));
            await oneInch.connect(user).approve(st1inch.address, ether('100'));
        }
        await oneInch.approve(st1inch.address, ether('100'));

        await st1inch.connect(resolver).deposit(ether('10'), lockDuration);
        await st1inch.connect(resolver).addPod(powerPod.address);
        await powerPod.connect(resolver).functions['register(string,string)']('Share', 'SHR');
        await powerPod.connect(resolver).delegate(resolver.address);
        const share = await (await ethers.getContractFactory('DelegatedShare')).attach(await powerPod.registration(resolver.address));
        const farm = await (await ethers.getContractFactory('MultiFarmingPod')).attach(await powerPod.defaultFarms(resolver.address));
        await farm.connect(resolver).setDistributor(resolver.address);
        await farm.connect(resolver).addRewardsToken(oneInch.address);
        await oneInch.connect(resolver).approve(farm.address, ether('50'));
        await farm.connect(resolver).startFarming(oneInch.address, ether('50'), time.duration.days('100'));

        await st1inch.connect(delegator).deposit(ether('10'), lockDuration);
        await st1inch.connect(delegator).addPod(powerPod.address);
        await powerPod.connect(delegator).delegate(resolver.address);

        return { owner, delegator, resolver, oneInch, st1inch, powerPod, share, farm };
    }

    it('PowerPod reverts with InsufficientGas when it gets the 500,000 gas St1inch gives it', async function () {
        const { delegator, st1inch, powerPod, share } = await setup();
        await network.provider.request({ method: 'hardhat_impersonateAccount', params: [st1inch.address] });
        await network.provider.send('hardhat_setBalance', [st1inch.address, '0x56BC75E2D63100000']);
        const st1inchSigner = await ethers.getSigner(st1inch.address);

        const data = powerPod.interface.encodeFunctionData('updateBalances', [constants.ZERO_ADDRESS, delegator.address, ether('1')]);
        const intrinsicGas = ethers.utils.arrayify(data).reduce((gas, byte) => gas + (byte === 0 ? 4 : 16), 21_000);

        await expect(
            st1inchSigner.sendTransaction({ to: powerPod.address, data, gasLimit: intrinsicGas + 500_000 }),
        ).to.be.revertedWithCustomError(share, 'InsufficientGas');

        await expect(
            st1inchSigner.sendTransaction({ to: powerPod.address, data, gasLimit: intrinsicGas + 2_000_000 }),
        ).to.not.be.reverted;
    });

    it('a st1INCH top-up does not reach dst1INCH and DelegatedShare, although the transaction has gas to spare', async function () {
        const { delegator, resolver, st1inch, powerPod, share } = await setup();
        const st1inchBefore = await st1inch.balanceOf(delegator.address);
        const dst1inchBefore = await powerPod.balanceOf(resolver.address);
        const sharesBefore = await share.balanceOf(delegator.address);

        const receipt = await (await st1inch.depositFor(delegator.address, ether('5'), { gasLimit: 5_000_000 })).wait();
        expect(receipt.gasUsed).to.be.lt(1_000_000);

        expect(await st1inch.balanceOf(delegator.address)).to.be.gt(st1inchBefore);
        expect(await powerPod.balanceOf(resolver.address)).to.equal(dst1inchBefore);
        expect(await share.balanceOf(delegator.address)).to.equal(sharesBefore);
    });

    it('after withdrawing all 1INCH the delegator keeps its shares and claims farm rewards', async function () {
        const { delegator, resolver, oneInch, st1inch, powerPod, share, farm } = await setup();
        await timeIncreaseTo((await st1inch.depositors(delegator.address)).unlockTime);
        await st1inch.connect(delegator).withdraw({ gasLimit: 5_000_000 });

        expect(await st1inch.balanceOf(delegator.address)).to.equal(0);
        expect(await share.balanceOf(delegator.address)).to.be.gt(0);
        expect(await powerPod.balanceOf(resolver.address)).to.be.gt(await st1inch.balanceOf(resolver.address));

        const farmedAtWithdrawal = await farm.farmed(oneInch.address, delegator.address);
        await timeIncreaseTo((await time.latest()) + time.duration.days('10'));
        expect(await farm.farmed(oneInch.address, delegator.address)).to.be.gt(farmedAtWithdrawal);

        const balanceBefore = await oneInch.balanceOf(delegator.address);
        await farm.connect(delegator).functions['claim(address)'](oneInch.address);
        expect(await oneInch.balanceOf(delegator.address)).to.be.gt(balanceBefore);
    });
});
