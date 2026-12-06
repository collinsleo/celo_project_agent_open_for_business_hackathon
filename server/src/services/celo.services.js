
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

// Celo Mainnet token addresses
const USDT_CONTRACT_ADDRESS =
  "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e";

const CNGN_CONTRACT_ADDRESS =
  "0xf6829d7393dae24509eb1e52ee8e572e2e271a4f";

const TOKEN_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)"
];

const usdtContract = new Contract(
  USDT_CONTRACT_ADDRESS,
  TOKEN_ABI,
  celoProvider
);

const cngnContract = new Contract(
  CNGN_CONTRACT_ADDRESS,
  TOKEN_ABI,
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

// Retrieve USDT balance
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

// Retrieve cNGN balance
async function getCngnBalance(address) {
  const walletAddress = validateWalletAddress(address);

  const [balance, decimals, symbol] = await Promise.all([
    cngnContract.balanceOf(walletAddress),
    cngnContract.decimals(),
    cngnContract.symbol()
  ]);

  return {
    symbol,
    balance: formatUnits(balance, decimals),
    decimals: Number(decimals),
    rawBalance: balance.toString()
  };
}

// Retrieve all supported wallet balances
async function getWalletBalances(address) {
  const walletAddress = validateWalletAddress(address);

  const network = await celoProvider.getNetwork();

  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new Error("Connected to the wrong blockchain network");
  }

  const [celo, usdt, cngn] = await Promise.all([
    getCeloBalance(walletAddress),
    getUsdtBalance(walletAddress),
    getCngnBalance(walletAddress)
  ]);

  return {
    address: walletAddress,
    network: "celo",
    chainId: CELO_CHAIN_ID,
    assets: {
      celo,
      usdt,
      cngn
    }
  };
}

module.exports = {
  getCeloBalance,
  getUsdtBalance,
  getCngnBalance,
  getWalletBalances
};
