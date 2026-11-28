
const {
  Contract,
  formatEther,
  formatUnits,
  isAddress,
  getAddress
} = require("ethers");

const {
  celoProvider,
  CELO_CHAIN_ID
} = require("../config/celo.config");

// Official USDT contract on Celo Mainnet
const USDT_CONTRACT_ADDRESS =
  "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";

// Functions we need from the USDT smart contract
const USDT_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)"
];

const usdtContract = new Contract(
  USDT_CONTRACT_ADDRESS,
  USDT_ABI,
  celoProvider
);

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
async function getUsdtBalance(address) {
  const walletAddress = validateWalletAddress(address);

  const [balance, decimals, symbol] = await Promise.all([
    usdtContract.balanceOf(walletAddress),
    usdtContract.decimals(),
    usdtContract.symbol()
  ]);

  return {
    symbol,
    balance: formatUnits(balance, decimals),
    decimals: Number(decimals),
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
