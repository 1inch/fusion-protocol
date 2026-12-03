const { getChainId } = require('hardhat');
const { idempotentDeployGetContract } = require('../test/helpers/utils.js');

module.exports = async ({ getNamedAccounts, deployments }) => {
    const chainId = await getChainId();

    console.log('running deploy script');
    console.log('network id ', chainId);

    const { deployer } = await getNamedAccounts();
    const st1inch = await deployments.get('St1inch');

    await idempotentDeployGetContract(
        'PowerPod',
        ['Delegated st1INCH', 'dst1INCH', st1inch.address],
        deployments,
        deployer,
        'PowerPodV2',
    );
};

module.exports.skip = async () => true;
