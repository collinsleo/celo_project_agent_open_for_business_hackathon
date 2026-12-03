const { getAddress, isAddress } = require("ethers");

const NETWORK_CHAIN_IDS = Object.freeze({
  mainnet: 42220,
  sepolia: 11142220
});

function requiredValue(env, name) {
  const value = env[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} is required for Celo network configuration`);
  }
  return value.trim();
}

function parseChainId(value) {
  if (!/^\d+$/.test(value)) {
    throw new Error("CELO_CHAIN_ID must be a positive integer");
  }

  const chainId = Number(value);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new Error("CELO_CHAIN_ID must be a positive safe integer");
  }
  return chainId;
}

function parseDecimals(value, name) {
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name} must be an integer from 0 to 255`);
  }

  const decimals = Number(value);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new Error(`${name} must be an integer from 0 to 255`);
  }
  return decimals;
}

function parseHttpUrl(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be a valid HTTP or HTTPS URL`);
  }

  if (!["http:", "https:"].includes(url.protocol) || !url.hostname) {
    throw new Error(`${name} must be a valid HTTP or HTTPS URL`);
  }
  return url.toString().replace(/\/$/, "");
}

function parseAddress(value, name) {
  if (!isAddress(value)) {
    throw new Error(`${name} must be a valid EVM address`);
  }
  return getAddress(value);
}

function parseBoolean(value, name) {
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${name} must be either "true" or "false"`);
}

function loadCeloConfig(env) {
  const network = requiredValue(env, "CELO_NETWORK").toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(NETWORK_CHAIN_IDS, network)) {
    throw new Error('CELO_NETWORK must be either "mainnet" or "sepolia"');
  }

  const chainId = parseChainId(requiredValue(env, "CELO_CHAIN_ID"));
  const expectedChainId = NETWORK_CHAIN_IDS[network];
  if (chainId !== expectedChainId) {
    throw new Error(
      `CELO_CHAIN_ID ${chainId} does not match CELO_NETWORK "${network}" (expected ${expectedChainId})`
    );
  }

  const swapEnabled = parseBoolean(
    requiredValue(env, "CELO_SWAP_ENABLED"),
    "CELO_SWAP_ENABLED"
  );
  if (network === "sepolia" && swapEnabled) {
    throw new Error("CELO_SWAP_ENABLED must be false on Celo Sepolia");
  }

  return Object.freeze({
    network,
    networkName: network === "mainnet" ? "Celo Mainnet" : "Celo Sepolia",
    chainId,
    rpcUrl: parseHttpUrl(requiredValue(env, "CELO_RPC_URL"), "CELO_RPC_URL"),
    nativeTokenAddress: parseAddress(
      requiredValue(env, "CELO_NATIVE_TOKEN_ADDRESS"),
      "CELO_NATIVE_TOKEN_ADDRESS"
    ),
    nativeDecimals: parseDecimals(
      requiredValue(env, "CELO_NATIVE_DECIMALS"),
      "CELO_NATIVE_DECIMALS"
    ),
    usdtAddress: parseAddress(
      requiredValue(env, "CELO_USDT_ADDRESS"),
      "CELO_USDT_ADDRESS"
    ),
    usdtDecimals: parseDecimals(
      requiredValue(env, "CELO_USDT_DECIMALS"),
      "CELO_USDT_DECIMALS"
    ),
    explorerUrl: parseHttpUrl(
      requiredValue(env, "CELO_EXPLORER_URL"),
      "CELO_EXPLORER_URL"
    ),
    swapEnabled
  });
}

async function verifyRpcNetwork(provider, config) {
  let network;
  try {
    network = await provider.getNetwork();
  } catch (error) {
    throw new Error(`Unable to query the configured Celo RPC: ${error.message}`);
  }

  const actualChainId = Number(network.chainId);
  if (actualChainId !== config.chainId) {
    throw new Error(
      `Celo RPC chain ID mismatch for "${config.network}": configured ${config.chainId}, RPC reported ${actualChainId}. Check CELO_NETWORK, CELO_CHAIN_ID and CELO_RPC_URL.`
    );
  }

  let blockNumber;
  try {
    blockNumber = await provider.getBlockNumber();
  } catch (error) {
    throw new Error(`Celo RPC is on the expected chain but unavailable: ${error.message}`);
  }

  return {
    connected: true,
    network: network.name,
    chainId: actualChainId,
    blockNumber
  };
}

module.exports = {
  loadCeloConfig,
  verifyRpcNetwork
};
