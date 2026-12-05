
const {
  Contract,
  formatUnits,
  parseUnits
} = require("ethers");

const {
  celoProvider,
  CELO_CHAIN_ID
} = require("../config/celo.config");

const ApiError = require("../utils/api-error");

const FACTORY_ADDRESS =
  "0xAfE208a311B21f13EF87E33A90049fC17A7acDEc";

const QUOTER_V2_ADDRESS =
  "0x82825d0554fA07f7FC52Ab63c961F330fdEFa8E8";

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

const FEE_TIERS = [100, 500, 3000, 10000];
const FEE_TIER_CONCURRENCY = 2;

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const FACTORY_ABI = [
  "function getPool(address tokenA,address tokenB,uint24 fee) view returns (address pool)"
];

const ERC20_ABI = [
  "function decimals() view returns (uint8)"
];

const POOL_ABI = [
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function fee() view returns (uint24)",
  "function liquidity() view returns (uint128)"
];

const QUOTER_V2_ABI = [
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)"
];

function getErrorMessage(error) {
  return error.shortMessage || error.reason || error.message || String(error);
}

function normalizeAssetSymbol(symbol, fieldName) {
  if (typeof symbol !== "string") {
    throw new ApiError(
      400,
      "INVALID_SWAP_ASSET",
      `${fieldName} must be CELO or USDT`
    );
  }

  const normalized = symbol.trim().toUpperCase();

  if (!Object.prototype.hasOwnProperty.call(ASSETS, normalized)) {
    throw new ApiError(
      400,
      "INVALID_SWAP_ASSET",
      `${fieldName} must be CELO or USDT`
    );
  }

  return normalized;
}

function validateSwapInput({
  tokenIn,
  tokenOut,
  amountIn,
  slippageBps
}) {
  const inputSymbol = normalizeAssetSymbol(tokenIn, "tokenIn");
  const outputSymbol = normalizeAssetSymbol(tokenOut, "tokenOut");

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

  if (
    typeof amountIn !== "string" ||
    !/^\d+(\.\d+)?$/.test(amountIn.trim())
  ) {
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
    slippageBps >= 10000
  ) {
    throw new ApiError(
      400,
      "INVALID_SLIPPAGE",
      "slippageBps must be an integer from 0 to 9999"
    );
  }

  return {
    inputSymbol,
    outputSymbol,
    rawAmountIn
  };
}

async function assertTokenDecimals(
  blockNumber,
  inputSymbol,
  outputSymbol
) {
  const symbols = [...new Set([inputSymbol, outputSymbol])];

  const results = await Promise.all(
    symbols.map(async symbol => {
      const token = new Contract(
        ASSETS[symbol].address,
        ERC20_ABI,
        celoProvider
      );

      const decimals = Number(
        await token.decimals({
          blockTag: blockNumber
        })
      );

      return {
        symbol,
        decimals
      };
    })
  );

  for (const result of results) {
    if (result.decimals !== ASSETS[result.symbol].decimals) {
      throw new ApiError(
        502,
        "TOKEN_DECIMALS_MISMATCH",
        `${result.symbol} token decimals do not match the configured value`
      );
    }
  }
}

async function quotePool({
  factory,
  quoter,
  tokenIn,
  tokenOut,
  rawAmountIn,
  feeTier,
  blockNumber
}) {
  const poolAddress = await factory.getPool(
    tokenIn.address,
    tokenOut.address,
    feeTier,
    {
      blockTag: blockNumber
    }
  );

  if (poolAddress.toLowerCase() === ZERO_ADDRESS.toLowerCase()) {
    return {
      feeTier,
      status: "unavailable",
      reason: "Factory returned no pool for this fee tier"
    };
  }

  const poolCode = await celoProvider.getCode(
    poolAddress,
    blockNumber
  );

  if (poolCode === "0x") {
    return {
      feeTier,
      poolAddress,
      status: "unavailable",
      reason: "Factory returned an address with no deployed contract code"
    };
  }

  const pool = new Contract(
    poolAddress,
    POOL_ABI,
    celoProvider
  );

  const [token0, token1, actualFee, liquidity] = await Promise.all([
    pool.token0({ blockTag: blockNumber }),
    pool.token1({ blockTag: blockNumber }),
    pool.fee({ blockTag: blockNumber }),
    pool.liquidity({ blockTag: blockNumber })
  ]);

  const expectedTokens = new Set([
    tokenIn.address.toLowerCase(),
    tokenOut.address.toLowerCase()
  ]);

  if (
    !expectedTokens.has(token0.toLowerCase()) ||
    !expectedTokens.has(token1.toLowerCase()) ||
    token0.toLowerCase() === token1.toLowerCase()
  ) {
    return {
      feeTier,
      poolAddress,
      status: "invalid",
      reason: "Pool token0/token1 do not match the requested token pair"
    };
  }

  if (Number(actualFee) !== feeTier) {
    return {
      feeTier,
      poolAddress,
      status: "invalid",
      reason: `Pool fee ${actualFee} does not match factory fee tier ${feeTier}`
    };
  }

  if (liquidity === 0n) {
    return {
      feeTier,
      poolAddress,
      status: "unavailable",
      reason: "Pool has zero liquidity"
    };
  }

  const quote = await quoter.quoteExactInputSingle.staticCall(
    {
      tokenIn: tokenIn.address,
      tokenOut: tokenOut.address,
      amountIn: rawAmountIn,
      fee: feeTier,
      sqrtPriceLimitX96: 0
    },
    {
      blockTag: blockNumber
    }
  );

  if (quote.amountOut <= 0n) {
    return {
      feeTier,
      poolAddress,
      status: "unavailable",
      reason: "Quoter returned zero output"
    };
  }

  return {
    feeTier,
    poolAddress,
    rawAmountOut: quote.amountOut,
    gasEstimate: quote.gasEstimate.toString(),
    status: "quoted"
  };
}

async function getSwapQuote({
  tokenIn,
  tokenOut,
  amountIn,
  slippageBps
}) {
  const {
    inputSymbol,
    outputSymbol,
    rawAmountIn
  } = validateSwapInput({
    tokenIn,
    tokenOut,
    amountIn,
    slippageBps
  });

  let network;
  let blockNumber;

  try {
    [network, blockNumber] = await Promise.all([
      celoProvider.getNetwork(),
      celoProvider.getBlockNumber()
    ]);
  } catch (error) {
    throw new ApiError(
      503,
      "CELO_RPC_UNAVAILABLE",
      `Unable to connect to Celo Mainnet: ${getErrorMessage(error)}`
    );
  }

  if (Number(network.chainId) !== CELO_CHAIN_ID) {
    throw new ApiError(
      503,
      "WRONG_NETWORK",
      `Swap quotes require Celo Mainnet (chain ID ${CELO_CHAIN_ID})`
    );
  }

  try {
    await assertTokenDecimals(
      blockNumber,
      inputSymbol,
      outputSymbol
    );
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    throw new ApiError(
      503,
      "CELO_RPC_UNAVAILABLE",
      `Unable to verify Celo token configuration: ${getErrorMessage(error)}`
    );
  }

  let factoryCode;
  let quoterCode;

  try {
    [factoryCode, quoterCode] = await Promise.all([
      celoProvider.getCode(FACTORY_ADDRESS, blockNumber),
      celoProvider.getCode(QUOTER_V2_ADDRESS, blockNumber)
    ]);
  } catch (error) {
    throw new ApiError(
      503,
      "CELO_RPC_UNAVAILABLE",
      `Unable to inspect Uniswap deployments: ${getErrorMessage(error)}`
    );
  }

  if (factoryCode === "0x" || quoterCode === "0x") {
    throw new ApiError(
      503,
      "UNISWAP_DEPLOYMENT_UNAVAILABLE",
      "Uniswap V3 Factory or QuoterV2 is not deployed at the configured Celo address"
    );
  }

  const factory = new Contract(
    FACTORY_ADDRESS,
    FACTORY_ABI,
    celoProvider
  );

  const quoter = new Contract(
    QUOTER_V2_ADDRESS,
    QUOTER_V2_ABI,
    celoProvider
  );

  const inputAsset = ASSETS[inputSymbol];
  const outputAsset = ASSETS[outputSymbol];

  const diagnostics = [];
  const successfulQuotes = [];

  // Process fee tiers in small concurrent batches to reduce RPC waiting
  // without overwhelming the provider with all route checks at once.
  for (
    let index = 0;
    index < FEE_TIERS.length;
    index += FEE_TIER_CONCURRENCY
  ) {
    const feeTierBatch = FEE_TIERS.slice(
      index,
      index + FEE_TIER_CONCURRENCY
    );

    const batchResults = await Promise.all(
      feeTierBatch.map(async feeTier => {
        try {
          return await quotePool({
            factory,
            quoter,
            tokenIn: inputAsset,
            tokenOut: outputAsset,
            rawAmountIn,
            feeTier,
            blockNumber
          });
        } catch (error) {
          return {
            feeTier,
            status: "failed",
            reason: getErrorMessage(error)
          };
        }
      })
    );

    for (const result of batchResults) {
      diagnostics.push({
        feeTier: result.feeTier,
        poolAddress: result.poolAddress || null,
        status: result.status,
        ...(result.reason ? { reason: result.reason } : {})
      });

      if (result.status === "quoted") {
        successfulQuotes.push(result);
      }
    }
  }

  if (successfulQuotes.length === 0) {
    const summary = diagnostics
      .map(({ feeTier, status, reason }) =>
        `${feeTier}: ${status}${reason ? ` (${reason})` : ""}`
      )
      .join("; ");

    throw new ApiError(
      502,
      "SWAP_ROUTE_UNAVAILABLE",
      `No usable Uniswap V3 route was quoted. ${summary}`,
      diagnostics
    );
  }

  successfulQuotes.sort((a, b) => {
    if (a.rawAmountOut === b.rawAmountOut) return 0;

    return a.rawAmountOut > b.rawAmountOut ? -1 : 1;
  });

  const bestQuote = successfulQuotes[0];

  const rawMinAmountOut =
    bestQuote.rawAmountOut *
    BigInt(10000 - slippageBps) /
    10000n;

  return {
    tokenIn: inputSymbol,
    tokenOut: outputSymbol,
    amountIn: formatUnits(
      rawAmountIn,
      inputAsset.decimals
    ),
    estimatedAmountOut: formatUnits(
      bestQuote.rawAmountOut,
      outputAsset.decimals
    ),
    minAmountOut: formatUnits(
      rawMinAmountOut,
      outputAsset.decimals
    ),
    slippageBps,
    feeTier: bestQuote.feeTier,
    poolAddress: bestQuote.poolAddress,
    gasEstimate: bestQuote.gasEstimate,
    blockNumber,
    quotedAt: new Date(),
    routeDiagnostics: diagnostics
  };
}

module.exports = {
  getSwapQuote
};
