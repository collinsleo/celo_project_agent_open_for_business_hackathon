
const {
  Contract,
  formatEther,
  formatUnits,
  isAddress,
  getAddress
} = require("ethers");

const {
  celoProvider,
  CELO_CHAIN_ID,
  celoConfig
} = require("../config/celo.config");

// Functions we need from the USDT smart contract
const USDT_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function symbol() view returns (string)"
];

// Validate wallet address
function validateWalletAddress(address) {
  if (!address || !isAddress(address)) {
    throw new Error("Invalid wallet address");
  }

  return getAddress(address);
}

// Retrieve native CELO balance
async function getCeloBalance(address) {
  const walletAddress = validateWalletAddress(address);

  const balance = await celoProvider.getBalance(walletAddress);

  return {
    symbol: "CELO",
    balance: formatEther(balance),
    rawBalance: balance.toString()
  };
}

// Retrieve USDT token balance
async function getUsdtBalance(
  address,
  config = celoConfig,
  provider = celoProvider
) {
  const walletAddress = validateWalletAddress(address);
  const usdtContract = new Contract(config.usdtAddress, USDT_ABI, provider);

  const [balance, symbol] = await Promise.all([
    usdtContract.balanceOf(walletAddress),
    usdtContract.symbol()
  ]);
  const decimals = config.usdtDecimals;

  return {
    symbol,
    balance: formatUnits(balance, decimals),
    decimals,
    rawBalance: balance.toString()
  };
}

// Retrieve both balances
async function getWalletBalances(address) {
  const walletAddress = validateWalletAddress(address);

  const network = await celoProvider.getNetwork();

  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new Error("Connected to the wrong blockchain network");
  }

  const [celo, usdt] = await Promise.all([
    getCeloBalance(walletAddress),
    getUsdtBalance(walletAddress)
  ]);

  return {
    address: walletAddress,
    network: "celo",
    chainId: CELO_CHAIN_ID,
    assets: {
      celo,
      usdt
    }
  };
}

module.exports = {
  getCeloBalance,
  getUsdtBalance,
  getWalletBalances
};
