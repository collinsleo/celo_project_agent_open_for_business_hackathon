
const { JsonRpcProvider } = require("ethers");

const CELO_RPC_URL =
  process.env.CELO_RPC_URL || "https://forno.celo.org";

const CELO_CHAIN_ID = 42220;

const celoProvider = new JsonRpcProvider(CELO_RPC_URL);

async function verifyCeloConnection() {
  try {
    const network = await celoProvider.getNetwork();

    if (Number(network.chainId) !== CELO_CHAIN_ID) {
      throw new Error(
        `Wrong network connected. Expected ${CELO_CHAIN_ID}, received ${network.chainId}`
      );
    }

    const blockNumber = await celoProvider.getBlockNumber();

    return {
      connected: true,
      network: network.name,
      chainId: Number(network.chainId),
      blockNumber
    };
  } catch (error) {
    throw new Error(`Celo connection failed: ${error.message}`);
  }
}

module.exports = {
  celoProvider,
  verifyCeloConnection,
  CELO_CHAIN_ID
};
