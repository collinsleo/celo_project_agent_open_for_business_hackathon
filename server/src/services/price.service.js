
const axios = require("axios");

const COINGECKO_API_URL =
  "https://api.coingecko.com/api/v3/simple/price";

const FRANKFURTER_API_URL =
  "https://api.frankfurter.dev/v1/latest";

const CACHE_TTL = 60 * 1000; // 60 seconds

let cachedPrices = null;
let cacheExpiresAt = 0;
let refreshPromise = null;

async function getCeloUsdPrice() {
  const response = await axios.get(COINGECKO_API_URL, {
    params: {
      ids: "celo",
      vs_currencies: "usd"
    },
    headers: {
      "x-cg-demo-api-key": process.env.COINGECKO_API_KEY
    },
    timeout: 10000
  });

  const price = response.data?.celo?.usd;

  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) {
    throw new Error("Invalid CELO price received from CoinGecko");
  }

  return price;
}


async function getUsdNgnRate() {
  const response = await axios.get(
    "https://api.frankfurter.dev/v2/rate/usd/ngn",
    {
      timeout: 10000
    }
  );

  const rate = response.data?.rate;

  if (
    typeof rate !== "number" ||
    !Number.isFinite(rate) ||
    rate <= 0
  ) {
    throw new Error("Invalid USD/NGN rate received from Frankfurter");
  }

  return rate;
}


async function getMarketPrices() {
  // 1. Return cached prices if they haven't expired
  if (cachedPrices && Date.now() < cacheExpiresAt) {
    return {
      ...cachedPrices,
      isStale: false
    };
  }

  // 2. Prevent multiple simultaneous API requests
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      // 3. Fetch both prices
      const [celoUsd, usdNgn] = await Promise.all([
        getCeloUsdPrice(),
        getUsdNgnRate()
      ]);

      // 4. Save the successful response in cache
      cachedPrices = {
        celoUsd,
        usdNgn,
        fetchedAt: new Date()
      };

      cacheExpiresAt = Date.now() + CACHE_TTL;

      return {
        ...cachedPrices,
        isStale: false
      };

    } catch (error) {
      // 5. If providers fail, use the previous cached prices
      if (cachedPrices) {
        return {
          ...cachedPrices,
          isStale: true
        };
      }

      throw error;

    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

module.exports = {
  getCeloUsdPrice,
  getUsdNgnRate,
  getMarketPrices
};
