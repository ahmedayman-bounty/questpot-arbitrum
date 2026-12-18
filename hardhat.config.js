require('@nomicfoundation/hardhat-ethers');
module.exports = {
  solidity: { version: '0.8.28', settings: { optimizer: { enabled: true, runs: 200 } } },
  paths: { sources: './contracts', tests: './test' },
};
