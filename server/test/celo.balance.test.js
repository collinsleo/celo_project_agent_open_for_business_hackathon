
require("dotenv").config();

const {
  getWalletBalances
} = require("../src/services/celo.services");

async function testBalances() {
  try {
    // Replace with your actual public Celo wallet address
    const walletAddress = "0x633ad9469645eebbb3d0b4be26c46b980fdbb9c4";

    const result = await getWalletBalances(walletAddress);

    console.log("Wallet balances retrieved successfully!");
    console.dir(result, { depth: null });

  } catch (error) {
    console.error("Balance retrieval failed:", error.message);
  }
}

testBalances();
