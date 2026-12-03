// SPDX-License-Identifier: MIT

pragma solidity 0.8.17;

import "@1inch/delegating/contracts/FarmingDelegationPod.sol";
import "./helpers/VotingPowerCalculator.sol";
import "./interfaces/IVotable.sol";
import "./St1inch.sol";

contract PowerPod is FarmingDelegationPod, VotingPowerCalculator, IVotable {
    uint256 private constant _MAX_SHARE_PODS = 3;
    uint256 private constant _SHARE_POD_GAS_LIMIT = 500_000;

    constructor(string memory name_, string memory symbol_, St1inch st1inch)
        FarmingDelegationPod(name_, symbol_, st1inch, _MAX_SHARE_PODS, _SHARE_POD_GAS_LIMIT)
        VotingPowerCalculator(st1inch.expBase(), st1inch.origin())
    {}

    function votingPowerOf(address account) external view virtual returns (uint256) {
        return _votingPowerAt(balanceOf(account), block.timestamp);
    }

    /// @notice Sets `account`'s balance in the share token of `delegatee` to its st1INCH balance
    /// if `account` delegates to `delegatee`, and to zero otherwise. Callable by anyone.
    function sync(address account, address delegatee) external {
        if (address(registration[delegatee]) == address(0)) revert NotRegisteredDelegatee();
        uint256 target = delegated[account] == delegatee ? token.podBalanceOf(address(this), account) : 0;
        _setShare(delegatee, account, target);
    }

    // St1inch calls PowerPod with 500_000 gas per balance update, and a share pod is only called when its whole
    // limit is still available, so in that call only dst1INCH moves. Shares follow in delegate() and sync().
    function _updateBalances(address from, address to, address fromDelegatee, address toDelegatee, uint256 amount) internal override {
        DelegationPod._updateBalances(from, to, fromDelegatee, toDelegatee, amount);
        if (msg.sender != address(token)) {
            if (fromDelegatee != address(0)) _setShare(fromDelegatee, from, 0);
            if (toDelegatee != address(0)) _setShare(toDelegatee, to, amount);
        }
    }

    function _setShare(address delegatee, address account, uint256 target) private {
        IDelegatedShare share = registration[delegatee];
        uint256 current = share.balanceOf(account);
        if (target > current) {
            share.mint(account, target - current);
        } else if (current > target) {
            share.burn(account, current - target);
        }
    }
}
