// SPDX-License-Identifier: MIT

pragma solidity 0.8.30;

import { PowerPod } from "../PowerPod.sol";
import { ISt1inch } from "@1inch/st1inch/contracts/interfaces/ISt1inch.sol";

contract PowerPodMock is PowerPod {
    constructor(string memory name, string memory symbol, ISt1inch st1inch, uint256 sharePodGasLimit)
        PowerPod(name, symbol, st1inch, sharePodGasLimit)
    {}

    function mint(address account, uint256 amount) external {
        _mint(account, amount);
    }

    function burn(address account, uint256 amount) external {
        _burn(account, amount);
    }

    function votingPowerOf(address account) external view override returns (uint256) {
        return balanceOf(account) / 2;
    }
}
