
const mongoose = require("mongoose");
const { formatUnits, parseUnits } = require("ethers");

const Wallet = require("../models/wallet.models");
const Swap = require("../models/swap.models");
const ApiError = require("../utils/api-error");
const { CELO_CHAIN_ID } = require("../config/celo.config");
const { getWalletBalances } = require("./celo.services");
const { getSwapQuote } = require("./swap.service");

const SWAP_EXPIRY_MILLISECONDS = 2 * 60 * 1000;

const ASSETS = {
  CELO: {
    address: "0x471EcE3750Da237f93B8E339c536989b8978a438",
    decimals: 18
  },
  USDT: {
    address: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e",
    decimals: 6
  }
};

const MAX_SLIPPAGE_BPS = 500;

function validateInput({ userId, tokenIn, tokenOut, amountIn, slippageBps }) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(400, "INVALID_USER_ID", "A valid user ID is required");
  }

  if (
    typeof tokenIn !== "string" ||
    typeof tokenOut !== "string" ||
    !Object.prototype.hasOwnProperty.call(ASSETS, tokenIn.trim().toUpperCase()) ||
    !Object.prototype.hasOwnProperty.call(ASSETS, tokenOut.trim().toUpperCase())
  ) {
    throw new ApiError(
      400,
      "INVALID_SWAP_ASSET",
      "tokenIn and tokenOut must be CELO or USDT"
    );
  }

  const inputSymbol = tokenIn.trim().toUpperCase();
  const outputSymbol = tokenOut.trim().toUpperCase();

  if (
    !(
      (inputSymbol === "CELO" && outputSymbol === "USDT") ||
      (inputSymbol === "USDT" && outputSymbol === "CELO")
    )
  ) {
    throw new ApiError(
      400,
      "UNSUPPORTED_SWAP_PAIR",
      "Only CELO to USDT and USDT to CELO swaps are supported"
    );
  }

  if (typeof amountIn !== "string" || !/^\d+(\.\d+)?$/.test(amountIn.trim())) {
    throw new ApiError(
      400,
      "INVALID_SWAP_AMOUNT",
      "amountIn must be a positive decimal string"
    );
  }

  let rawAmountIn;

  try {
    rawAmountIn = parseUnits(
      amountIn.trim(),
      ASSETS[inputSymbol].decimals
    );
  } catch (error) {
    throw new ApiError(
      400,
      "INVALID_SWAP_AMOUNT",
      `amountIn cannot have more than ${ASSETS[inputSymbol].decimals} decimal places`
    );
  }

  if (rawAmountIn <= 0n) {
    throw new ApiError(
      400,
      "INVALID_SWAP_AMOUNT",
      "amountIn must be greater than zero"
    );
  }

  if (
    typeof slippageBps !== "number" ||
    !Number.isInteger(slippageBps) ||
    slippageBps < 0 ||
    slippageBps > MAX_SLIPPAGE_BPS
  ) {
    throw new ApiError(
      400,
      "INVALID_SLIPPAGE",
      `slippageBps must be an integer from 0 to ${MAX_SLIPPAGE_BPS}`
    );
  }

  return {
    inputSymbol,
    outputSymbol,
    rawAmountIn
  };
}

function getRawBalance(balance, symbol) {
  if (
    typeof balance?.rawBalance !== "string" ||
    !/^\d+$/.test(balance.rawBalance)
  ) {
    throw new ApiError(
      503,
      "BALANCE_UNAVAILABLE",
      `Unable to verify the ${symbol} balance`
    );
  }

  return BigInt(balance.rawBalance);
}

async function prepareSwap({
  userId,
  tokenIn,
  tokenOut,
  amountIn,
  slippageBps
}) {
  const {
    inputSymbol,
    outputSymbol,
    rawAmountIn
  } = validateInput({
    userId,
    tokenIn,
    tokenOut,
    amountIn,
    slippageBps
  });

  const wallet = await Wallet.findOne({
    user: userId,
    network: "celo",
    chainId: CELO_CHAIN_ID,
    status: "active"
  });

  if (!wallet) {
    throw new ApiError(
      404,
      "ACTIVE_WALLET_NOT_FOUND",
      "You do not have an active Celo Mainnet wallet"
    );
  }

  // Start both independent blockchain requests together.
  // Balance errors retain their original API error handling.
  const balancesPromise = getWalletBalances(wallet.address).catch(error => {
    throw new ApiError(
      503,
      "BALANCE_UNAVAILABLE",
      `Unable to retrieve wallet balances: ${error.message}`
    );
  });

  const [quote, walletBalances] = await Promise.all([
    getSwapQuote({
      tokenIn: inputSymbol,
      tokenOut: outputSymbol,
      amountIn: amountIn.trim(),
      slippageBps
    }),
    balancesPromise
  ]);

  if (
    walletBalances.network !== "celo" ||
    walletBalances.chainId !== CELO_CHAIN_ID
  ) {
    throw new ApiError(
      503,
      "WRONG_BALANCE_NETWORK",
      "Wallet balances were not returned for Celo Mainnet"
    );
  }

  const inputBalance = walletBalances.assets[inputSymbol.toLowerCase()];

  const inputDecimals = inputSymbol === "CELO"
    ? ASSETS.CELO.decimals
    : Number(inputBalance?.decimals);

  if (inputDecimals !== ASSETS[inputSymbol].decimals) {
    throw new ApiError(
      503,
      "TOKEN_DECIMALS_MISMATCH",
      `The returned ${inputSymbol} balance has unexpected decimals`
    );
  }

  const availableInputRaw = getRawBalance(inputBalance, inputSymbol);

  if (availableInputRaw < rawAmountIn) {
    throw new ApiError(
      400,
      "INSUFFICIENT_INPUT_BALANCE",
      `Your ${inputSymbol} balance is insufficient`
    );
  }

  const celoBalanceRaw = getRawBalance(
    walletBalances.assets.celo,
    "CELO"
  );

  const outputDecimals = ASSETS[outputSymbol].decimals;

  let quotedAmountOutRaw;
  let minAmountOutRaw;

  try {
    quotedAmountOutRaw = parseUnits(
      quote.estimatedAmountOut,
      outputDecimals
    );

    minAmountOutRaw = parseUnits(
      quote.minAmountOut,
      outputDecimals
    );
  } catch (error) {
    throw new ApiError(
      502,
      "INVALID_SWAP_QUOTE",
      "The quote service returned amounts that cannot be represented in token units"
    );
  }

  const quotedAt = new Date(quote.quotedAt);

  if (Number.isNaN(quotedAt.getTime())) {
    throw new ApiError(
      502,
      "INVALID_SWAP_QUOTE",
      "The quote service returned an invalid quote timestamp"
    );
  }

  const expiresAt = new Date(
    quotedAt.getTime() + SWAP_EXPIRY_MILLISECONDS
  );

  const swap = new Swap({
    user: userId,
    wallet: wallet._id,
    network: "celo",
    chainId: CELO_CHAIN_ID,
    tokenIn: inputSymbol,
    tokenOut: outputSymbol,
    tokenInAddress: ASSETS[inputSymbol].address,
    tokenOutAddress: ASSETS[outputSymbol].address,
    tokenInDecimals: inputDecimals,
    tokenOutDecimals: outputDecimals,
    amountIn: quote.amountIn,
    quotedAmountOut: quote.estimatedAmountOut,
    minAmountOut: quote.minAmountOut,
    amountInRaw: rawAmountIn.toString(),
    quotedAmountOutRaw: quotedAmountOutRaw.toString(),
    minAmountOutRaw: minAmountOutRaw.toString(),
    poolAddress: quote.poolAddress,
    feeTier: quote.feeTier,
    slippageBps: quote.slippageBps,
    gasEstimate: quote.gasEstimate,
    quoteBlockNumber: quote.blockNumber,
    quotedAt,
    expiresAt,
    status: "prepared"
  });

  await swap.save();

  return {
    swap: swap.toObject(),
    review: {
      tokenIn: inputSymbol,
      tokenOut: outputSymbol,
      amountIn: quote.amountIn,
      estimatedAmountOut: quote.estimatedAmountOut,
      minAmountOut: quote.minAmountOut,
      slippageBps: quote.slippageBps,
      poolAddress: quote.poolAddress,
      feeTier: quote.feeTier,
      network: "Celo Mainnet",
      quoteBlockNumber: quote.blockNumber,
      quotedAt,
      expiresAt,
      balances: {
        inputToken: formatUnits(availableInputRaw, inputDecimals),
        celo: formatUnits(celoBalanceRaw, ASSETS.CELO.decimals)
      },
      gasEstimate: {
        quoterGasUnits: quote.gasEstimate,
        feeCheckStatus: "unavailable",
        message: "The QuoterV2 gas estimate is not an execution fee. Swap-router transaction gas and its CELO fee cannot be estimated accurately until the execution transaction is built."
      }
    }
  };
}

module.exports = {
  prepareSwap
};
