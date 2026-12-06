
const { getWalletBalances } = require("./celo.services");
const { getMarketPrices } = require("./price.service");
const Wallet = require("../models/wallet.models");

async function getPortfolioSummary(userId) {
  const wallet = await Wallet.findOne({
    user: userId,
    network: "celo",
    status: "active"
  });

  if (!wallet) {
    throw new Error("No active Celo wallet found");
  }

  // Fetch blockchain balances and market prices together
  const [walletData, prices] = await Promise.all([
    getWalletBalances(wallet.address),
    getMarketPrices()
  ]);

  const usdtBalance = Number(walletData.assets.usdt.balance);
  const celoBalance = Number(walletData.assets.celo.balance);
  const cngnBalance = Number(walletData.assets.cngn.balance);

  const usdNgn = Number(prices.usdNgn);

  if (
    !Number.isFinite(usdNgn) ||
    usdNgn <= 0
  ) {
    throw new Error("Invalid USD/NGN exchange rate");
  }

  // Calculate individual USD values
  const usdtUsdValue = usdtBalance;
  const celoUsdValue = celoBalance * prices.celoUsd;
  const cngnUsdValue = cngnBalance / usdNgn;

  // Calculate combined portfolio value
  const totalValue =
    usdtUsdValue +
    celoUsdValue +
    cngnUsdValue;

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

      cngn: {
        symbol: "cNGN",
        balance: walletData.assets.cngn.balance,
        usdPrice: Number((1 / usdNgn).toFixed(8)),
        usdValue: Number(cngnUsdValue.toFixed(2)),
        available: true
      },

      // Retained temporarily for compatibility with older frontend code.
      // Do not include this in the portfolio total.
      ngn: {
        symbol: "NGN",
        balance: null,
        usdPrice: Number((1 / usdNgn).toFixed(8)),
        usdValue: null,
        available: false
      }
    }
  };
}

module.exports = {
  getPortfolioSummary
};
