const test = require("node:test");
const assert = require("node:assert/strict");
const {
  loadCeloConfig,
  verifyRpcNetwork
} = require("../src/config/celo-network-config");

const MAINNET_CONFIG = {
  CELO_NETWORK: "mainnet",
  CELO_RPC_URL: "https://forno.celo.org",
  CELO_CHAIN_ID: "42220",
  CELO_NATIVE_TOKEN_ADDRESS: "0x471EcE3750Da237f93B8E339c536989b8978a438",
  CELO_NATIVE_DECIMALS: "18",
  CELO_USDT_ADDRESS: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e",
  CELO_USDT_DECIMALS: "6",
  CELO_EXPLORER_URL: "https://celoscan.io",
  CELO_SWAP_ENABLED: "true"
};

const SEPOLIA_CONFIG = {
  CELO_NETWORK: "sepolia",
  CELO_RPC_URL: "https://forno.celo-sepolia.celo-testnet.org",
  CELO_CHAIN_ID: "11142220",
  CELO_NATIVE_TOKEN_ADDRESS: "0x471EcE3750Da237f93B8E339c536989b8978a438",
  CELO_NATIVE_DECIMALS: "18",
  CELO_USDT_ADDRESS: "0xd077A400968890Eacc75cdc901F0356c943e4fDb",
  CELO_USDT_DECIMALS: "6",
  CELO_EXPLORER_URL: "https://celo-sepolia.blockscout.com",
  CELO_SWAP_ENABLED: "false"
};

test("validates the Mainnet configuration", () => {
  const config = loadCeloConfig(MAINNET_CONFIG);
  assert.equal(config.network, "mainnet");
  assert.equal(config.chainId, 42220);
  assert.equal(config.nativeDecimals, 18);
  assert.equal(config.usdtDecimals, 6);
  assert.equal(config.swapEnabled, true);
});

test("validates the Sepolia configuration with swaps disabled", () => {
  const config = loadCeloConfig(SEPOLIA_CONFIG);
  assert.equal(config.network, "sepolia");
  assert.equal(config.chainId, 11142220);
  assert.equal(config.swapEnabled, false);
});

test("rejects an invalid network selection", () => {
  assert.throws(
    () => loadCeloConfig({ ...MAINNET_CONFIG, CELO_NETWORK: "alfajores" }),
    /CELO_NETWORK must be either "mainnet" or "sepolia"/
  );
});

test("rejects a chain ID that does not match the selected network", () => {
  assert.throws(
    () => loadCeloConfig({ ...SEPOLIA_CONFIG, CELO_CHAIN_ID: "42220" }),
    /does not match CELO_NETWORK "sepolia"/
  );
});

test("rejects a missing RPC URL", () => {
  assert.throws(
    () => loadCeloConfig({ ...MAINNET_CONFIG, CELO_RPC_URL: "" }),
    /CELO_RPC_URL is required/
  );
});

test("rejects an invalid token address", () => {
  assert.throws(
    () => loadCeloConfig({ ...SEPOLIA_CONFIG, CELO_USDT_ADDRESS: "not-an-address" }),
    /CELO_USDT_ADDRESS must be a valid EVM address/
  );
});

test("does not allow swaps to be enabled on Sepolia", () => {
  assert.throws(
    () => loadCeloConfig({ ...SEPOLIA_CONFIG, CELO_SWAP_ENABLED: "true" }),
    /CELO_SWAP_ENABLED must be false on Celo Sepolia/
  );
});

test("verifies the configured RPC chain using a mocked provider", async () => {
  const result = await verifyRpcNetwork(
    {
      getNetwork: async () => ({ name: "unknown", chainId: 11142220n }),
      getBlockNumber: async () => 12345
    },
    loadCeloConfig(SEPOLIA_CONFIG)
  );

  assert.deepEqual(result, {
    connected: true,
    network: "unknown",
    chainId: 11142220,
    blockNumber: 12345
  });
});

test("rejects an RPC whose actual chain ID does not match configuration", async () => {
  await assert.rejects(
    () => verifyRpcNetwork(
      {
        getNetwork: async () => ({ name: "unknown", chainId: 42220n }),
        getBlockNumber: async () => 12345
      },
      loadCeloConfig(SEPOLIA_CONFIG)
    ),
    /Celo RPC chain ID mismatch for "sepolia": configured 11142220, RPC reported 42220/
  );
});
