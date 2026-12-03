const test = require("node:test");
const assert = require("node:assert/strict");
const { Interface, getAddress } = require("ethers");
const {
  loadCeloConfig
} = require("../src/config/celo-network-config");
const { getUsdtBalance } = require("../src/services/celo.services");

const WALLET_ADDRESS = "0x633ad9469645eebbb3d0b4be26c46b980fdbb9c4";
const TOKEN_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function symbol() view returns (string)"
];
const tokenInterface = new Interface(TOKEN_ABI);
const BALANCE = 1234567n;

const NETWORKS = [
  {
    name: "Mainnet",
    env: {
      CELO_NETWORK: "mainnet",
      CELO_RPC_URL: "https://forno.celo.org",
      CELO_CHAIN_ID: "42220",
      CELO_NATIVE_TOKEN_ADDRESS: "0x471EcE3750Da237f93B8E339c536989b8978a438",
      CELO_NATIVE_DECIMALS: "18",
      CELO_USDT_ADDRESS: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e",
      CELO_USDT_DECIMALS: "6",
      CELO_EXPLORER_URL: "https://celoscan.io",
      CELO_SWAP_ENABLED: "true"
    }
  },
  {
    name: "Sepolia",
    env: {
      CELO_NETWORK: "sepolia",
      CELO_RPC_URL: "https://forno.celo-sepolia.celo-testnet.org",
      CELO_CHAIN_ID: "11142220",
      CELO_NATIVE_TOKEN_ADDRESS: "0x471EcE3750Da237f93B8E339c536989b8978a438",
      CELO_NATIVE_DECIMALS: "18",
      CELO_USDT_ADDRESS: "0xd077A400968890Eacc75cdc901F0356c943e4fDb",
      CELO_USDT_DECIMALS: "6",
      CELO_EXPLORER_URL: "https://celo-sepolia.blockscout.com",
      CELO_SWAP_ENABLED: "false"
    }
  }
];

for (const network of NETWORKS) {
  test(`reads the configured ${network.name} USDT contract and decimals`, async () => {
    const config = loadCeloConfig(network.env);
    const calls = [];
    const provider = {
      async call(transaction) {
        calls.push(transaction);
        const method = tokenInterface.parseTransaction({
          data: transaction.data
        }).name;

        if (method === "balanceOf") {
          return tokenInterface.encodeFunctionResult("balanceOf", [BALANCE]);
        }
        if (method === "symbol") {
          return tokenInterface.encodeFunctionResult("symbol", ["USD₮"]);
        }
        throw new Error(`Unexpected contract call: ${method}`);
      }
    };

    const result = await getUsdtBalance(WALLET_ADDRESS, config, provider);

    assert.equal(calls.length, 2);
    assert.ok(calls.every(
      call => getAddress(call.to) === config.usdtAddress
    ));
    assert.deepEqual(result, {
      symbol: "USD₮",
      balance: "1.234567",
      decimals: 6,
      rawBalance: BALANCE.toString()
    });
  });
}
