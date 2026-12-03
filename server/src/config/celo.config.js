
const { JsonRpcProvider } = require("ethers");
const { loadCeloConfig, verifyRpcNetwork } = require("./celo-network-config");

const celoConfig = loadCeloConfig(process.env);
const CELO_RPC_URL = celoConfig.rpcUrl;
const CELO_CHAIN_ID = celoConfig.chainId;
const celoProvider = new JsonRpcProvider(celoConfig.rpcUrl);

async function verifyCeloConnection(provider = celoProvider) {
  return verifyRpcNetwork(provider, celoConfig);
}

module.exports = {
  celoConfig,
  celoProvider,
  verifyCeloConnection,
  CELO_CHAIN_ID,
  CELO_RPC_URL
};
