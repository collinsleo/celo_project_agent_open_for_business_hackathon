
require("dotenv").config();

const {
  verifyCeloConnection
} = require("../src/config/celo.config");

async function testConnection() {
  try {
    const result = await verifyCeloConnection();

    console.log("Celo connection successful!");
    console.log(result);
  } catch (error) {
    console.error(error.message);
  }
}

testConnection();
