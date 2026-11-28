
const env = require("dotenv")
env.config();

const mongoose = require("mongoose");
const { getPortfolioSummary } = require("../src/services/portfolio.service");

async function testPortfolio() {
  try {
    
    await mongoose.connect('mongodb://localhost:27017/celo_project_agent');

    // Replace with the ID of your registered user
    const userId = "6b01eef284b8e2ab9e6f37ec";

    const portfolio = await getPortfolioSummary(userId);

    console.dir(portfolio, { depth: null });

  } catch (error) {
    console.error("Portfolio error:", error.message);
  } finally {
    await mongoose.disconnect();
  }
}

testPortfolio();
