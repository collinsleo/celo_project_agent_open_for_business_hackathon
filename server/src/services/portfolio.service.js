
const { getWalletBalances } = require("./celo.services");
const { getMarketPrices } = require("./price.service");
const Wallet = require("../models/wallet.models");

async function getPortfolioSummary(userId) {
  // 1. Get the user's wallet
  const wallet = await Wallet.findOne({
    user: userId,
    network: "celo",
    status: "active"
  });

  if (!wallet) {
    throw new Error("No active Celo wallet found");
  }

  // 2. Fetch balances and market prices together
  const [walletData, prices] = await Promise.all([
    getWalletBalances(wallet.address),
    getMarketPrices()
  ]);

  // 3. Convert blockchain balances to numbers
  const usdtBalance = Number(walletData.assets.usdt.balance);
  const celoBalance = Number(walletData.assets.celo.balance);

  // 4. Calculate individual USD values
  const usdtUsdValue = usdtBalance;
  const celoUsdValue = celoBalance * prices.celoUsd;

  // 5. NGN wallet is not implemented yet
  const ngnBalance = null;
  const ngnUsdValue = null;

  // 6. Calculate total estimated portfolio value
  const totalValue = usdtUsdValue + celoUsdValue;

  return {
    portfolio: {
      currency: "USD",
      totalValue: Number(totalValue.toFixed(2)),
      estimated: true,
      fetchedAt: prices.fetchedAt,
      pricesStale: prices.isStale
    },

    assets: {
      usdt: {
        symbol: "USDT",
        balance: walletData.assets.usdt.balance,
        usdPrice: 1,
        usdValue: Number(usdtUsdValue.toFixed(2)),
        available: true
      },

      celo: {
        symbol: "CELO",
        balance: walletData.assets.celo.balance,
        usdPrice: prices.celoUsd,
        usdValue: Number(celoUsdValue.toFixed(2)),
        available: true
      },

      ngn: {
        symbol: "NGN",
        balance: ngnBalance,
        usdPrice: prices.usdNgn > 0
          ? Number((1 / prices.usdNgn).toFixed(8))
          : null,
        usdValue: ngnUsdValue,
        available: false
      }
    }
  };
}

module.exports = {
  getPortfolioSummary
};
