
require("dotenv").config();

const { getMarketPrices , getCeloUsdPrice, getUsdNgnRate} = require("../src/services/price.service");

async function testPrices() {
  try {
    const prices = await getMarketPrices();

    console.log("Market prices:", prices);
  } catch (error) {
    console.error("Price service error:", error.response?.data || error.message);
  }
}

testPrices();
