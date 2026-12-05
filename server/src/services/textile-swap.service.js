
const mongoose = require("mongoose");
const {
  Contract,
  Interface,
  formatEther,
  formatUnits,
  getAddress,
  isAddress,
  keccak256,
  parseUnits
} = require("ethers");

const TextileSwap = require("../models/textile-swap.models");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");
const { celoProvider, CELO_CHAIN_ID } = require("../config/celo.config");
const { getWalletSigner } = require("./wallet.service");
const { textileFxApi } = require("./textile-fx-api.service");

const ASSETS = Object.freeze({
  cNGN: {
    address: "0xf6829d7393dae24509eb1e52ee8e572e2e271a4f",
    decimals: 6
  },
  USDT: {
    address: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e",
    decimals: 6
  }
});

const REACTOR_ADDRESS = "0xa9aa0a64769cbed4d3b1ceb4df01cde915c235b3";

const VAULT_ORDER_EXECUTOR_ADDRESS =
  "0x01b006d5c687bde182aa36f542f1f014144742e2";

const ALLOWED_SETTLEMENT_ADDRESSES = new Set([
  REACTOR_ADDRESS,
  VAULT_ORDER_EXECUTOR_ADDRESS
]);

const ERC20_ABI = [
  "function decimals() view returns (uint8)",
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner,address spender) view returns (uint256)",
  "function approve(address spender,uint256 amount) returns (bool)"
];

const APPROVE_INTERFACE = new Interface(ERC20_ABI);
const MAX_AMOUNT_DIGITS = 78;

function safeUserId(userId) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(
      400,
      "INVALID_USER_ID",
      "A valid user ID is required."
    );
  }

  return userId;
}

function parseAmount(amount, decimals) {
  if (
    typeof amount !== "string" ||
    !/^\d+(?:\.\d+)?$/.test(amount.trim())
  ) {
    throw new ApiError(
      400,
      "INVALID_TEXTILE_AMOUNT",
      "Enter a positive decimal amount."
    );
  }

  if (amount.replace(/\D/g, "").length > MAX_AMOUNT_DIGITS) {
    throw new ApiError(
      400,
      "INVALID_TEXTILE_AMOUNT",
      "The amount is too large."
    );
  }

  let raw;

  try {
    raw = parseUnits(amount.trim(), decimals);
  } catch (error) {
    throw new ApiError(
      400,
      "INVALID_TEXTILE_AMOUNT",
      `Amount supports at most ${decimals} decimal places.`
    );
  }

  if (raw <= 0n) {
    throw new ApiError(
      400,
      "INVALID_TEXTILE_AMOUNT",
      "Amount must be greater than zero."
    );
  }

  return raw;
}

function parseRawAmount(value, field, { allowZero = false } = {}) {
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value) ||
    value.length > MAX_AMOUNT_DIGITS
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      `Textile returned an invalid ${field}.`
    );
  }

  const raw = BigInt(value);

  if (!allowZero && raw <= 0n) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      `Textile returned an invalid ${field}.`
    );
  }

  return raw;
}

function formatHumanUnits(value, decimals) {
  return formatUnits(value, decimals).replace(/\.?0+$/, "");
}

function parseTimestamp(value, field) {
  const timestamp = new Date(value);

  if (
    typeof value !== "string" ||
    !Number.isFinite(timestamp.getTime())
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      `Textile returned an invalid ${field}.`
    );
  }

  return timestamp;
}

function validatePair(tokenIn, tokenOut) {
  if (
    !(
      (tokenIn === "cNGN" && tokenOut === "USDT") ||
      (tokenIn === "USDT" && tokenOut === "cNGN")
    )
  ) {
    throw new ApiError(
      400,
      "UNSUPPORTED_TEXTILE_PAIR",
      "Only cNGN ↔ USDT is available on Textile FX for Celo."
    );
  }
}

function validateHexData(data, label) {
  if (
    typeof data !== "string" ||
    !/^0x[0-9a-fA-F]+$/.test(data) ||
    data.length > 200_002
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      `Textile returned invalid ${label} calldata.`
    );
  }
}

function parseNativeValue(value, label) {
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value) ||
    value.length > MAX_AMOUNT_DIGITS
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      `Textile returned an invalid ${label} value.`
    );
  }

  return BigInt(value);
}

function getTxChainId(transaction, label) {
  const chainId = Number(transaction?.chainId);

  if (
    !Number.isSafeInteger(chainId) ||
    chainId !== CELO_CHAIN_ID
  ) {
    throw new ApiError(
      502,
      "TEXTILE_WRONG_CHAIN",
      `Textile ${label} transaction is not for Celo Mainnet.`
    );
  }

  return chainId;
}

function validateFirmQuote(
  data,
  { walletAddress, tokenIn, tokenOut, amountInRaw, now }
) {
  if (
    !data ||
    data.status !== "quoted" ||
    typeof data.rfqId !== "string" ||
    !/^rfq_[A-Za-z0-9_-]{4,128}$/.test(data.rfqId) ||
    typeof data.claimToken !== "string" ||
    !/^rfqc_[A-Za-z0-9._-]{8,512}$/.test(data.claimToken)
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned an incomplete firm quote."
    );
  }

  const quote = data.quote;
  const transactions = data.transactions;

  if (
    !quote ||
    typeof quote !== "object" ||
    !transactions ||
    typeof transactions !== "object"
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned an incomplete firm quote."
    );
  }

  const sellAmountRaw = parseRawAmount(
    quote.sellAmount,
    "sell amount"
  );

  const buyAmountRaw = parseRawAmount(
    quote.buyAmount,
    "buy amount"
  );

  const feeAmountRaw = parseRawAmount(
    quote.feeAmount,
    "fee amount",
    { allowZero: true }
  );

  const takerPaysRaw = parseRawAmount(
    quote.takerPays,
    "taker debit"
  );

  if (
    sellAmountRaw !== amountInRaw ||
    takerPaysRaw > sellAmountRaw
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned amounts that do not match the requested trade."
    );
  }

  if (
    typeof quote.taker !== "string" ||
    !isAddress(quote.taker) ||
    getAddress(quote.taker) !== getAddress(walletAddress)
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned a quote for a different wallet."
    );
  }

  const expiresAt = parseTimestamp(
    quote.expiresAt,
    "quote expiry"
  );

  const orderDeadline = parseTimestamp(
    quote.orderDeadline,
    "order deadline"
  );

  const latestOrderDeadline = parseTimestamp(
    quote.latestOrderDeadline,
    "latest order deadline"
  );

  if (
    expiresAt <= now ||
    orderDeadline <= now ||
    latestOrderDeadline <= now ||
    orderDeadline > latestOrderDeadline ||
    expiresAt > latestOrderDeadline
  ) {
    throw new ApiError(
      502,
      "TEXTILE_QUOTE_EXPIRED",
      "Textile returned an expired or inconsistent quote."
    );
  }

  if (
    typeof quote.reactor !== "string" ||
    !isAddress(quote.reactor)
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned an invalid settlement address."
    );
  }

  if (quote.reactor.toLowerCase() !== REACTOR_ADDRESS) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned a reactor that is not deployed for this Celo integration."
    );
  }

  const spender = quote.spender || quote.reactor;

  if (
    !isAddress(spender) ||
    !ALLOWED_SETTLEMENT_ADDRESSES.has(spender.toLowerCase())
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned an unsupported Celo spender."
    );
  }

  const tokenAddress = ASSETS[tokenIn].address;
  const approval = transactions.approval;
  const swap = transactions.swap;

  if (
    !approval ||
    !swap ||
    !isAddress(approval.to) ||
    approval.to.toLowerCase() !== tokenAddress ||
    !isAddress(swap.to) ||
    !ALLOWED_SETTLEMENT_ADDRESSES.has(swap.to.toLowerCase()) ||
    swap.to.toLowerCase() !== spender.toLowerCase()
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned transaction destinations outside the supported Celo settlement contracts."
    );
  }

  getTxChainId(approval, "approval");
  getTxChainId(swap, "swap");

  validateHexData(approval.data, "approval");
  validateHexData(swap.data, "swap");

  if (
    parseNativeValue(approval.value, "approval") !== 0n ||
    parseNativeValue(swap.value, "swap") !== 0n
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile transactions must not transfer native Celo value."
    );
  }

  let approvalCall;

  try {
    approvalCall = APPROVE_INTERFACE.parseTransaction({
      data: approval.data
    });
  } catch (error) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile returned invalid approval calldata."
    );
  }

  if (
    !approvalCall ||
    approvalCall.name !== "approve" ||
    approvalCall.args[0].toLowerCase() !== spender.toLowerCase() ||
    BigInt(approvalCall.args[1]) !== takerPaysRaw
  ) {
    throw new ApiError(
      502,
      "TEXTILE_INVALID_QUOTE",
      "Textile approval calldata does not match the quoted debit and spender."
    );
  }

  return {
    rfqId: data.rfqId,
    claimToken: data.claimToken,
    status: data.status,

    amounts: {
      sellAmountRaw,
      buyAmountRaw,
      feeAmountRaw,
      takerPaysRaw
    },

    expiresAt,
    orderDeadline,
    latestOrderDeadline,

    takerAddress: getAddress(quote.taker),
    reactorAddress: getAddress(quote.reactor),
    spenderAddress: getAddress(spender),

    quoteData: {
      sellAmount: quote.sellAmount,
      buyAmount: quote.buyAmount,
      feeAmount: quote.feeAmount,
      takerPays: quote.takerPays,
      rateRay:
        typeof quote.rateRay === "string"
          ? quote.rateRay
          : null,
      expiresAt: quote.expiresAt,
      orderDeadline: quote.orderDeadline,
      latestOrderDeadline: quote.latestOrderDeadline,
      reactor: getAddress(quote.reactor),
      spender: getAddress(spender),
      taker: getAddress(quote.taker)
    },

    transactionData: {
      approval: {
        to: getAddress(approval.to),
        data: approval.data,
        value: "0",
        chainId: CELO_CHAIN_ID
      },

      swap: {
        to: getAddress(swap.to),
        data: swap.data,
        value: "0",
        chainId: CELO_CHAIN_ID
      }
    }
  };
}

function createTextileSwapService({
  Model = TextileSwap,
  WalletModel = Wallet,
  provider = celoProvider,
  api = textileFxApi,
  createTokenContract = (address, runner) =>
    new Contract(address, ERC20_ABI, runner),
  getSigner = getWalletSigner,
  now = () => new Date()
} = {}) {
  async function assertMainnet() {
    let network;

    try {
      network = await provider.getNetwork();
    } catch (error) {
      throw new ApiError(
        503,
        "CELO_RPC_UNAVAILABLE",
        "Unable to connect to Celo Mainnet."
      );
    }

    if (Number(network.chainId) !== CELO_CHAIN_ID) {
      throw new ApiError(
        503,
        "WRONG_NETWORK",
        "Textile FX requires Celo Mainnet (chain ID 42220)."
      );
    }
  }

  async function getOwnedWallet(userId) {
    const wallet = await WalletModel.findOne({
      user: userId,
      network: "celo",
      chainId: CELO_CHAIN_ID,
      walletType: "platform",
      status: "active"
    });

    if (!wallet) {
      throw new ApiError(
        404,
        "ACTIVE_WALLET_NOT_FOUND",
        "An active ZeekPay Celo wallet was not found."
      );
    }

    if (
      typeof wallet.address !== "string" ||
      !isAddress(wallet.address)
    ) {
      throw new ApiError(
        500,
        "INVALID_WALLET_ADDRESS",
        "The ZeekPay wallet address is invalid."
      );
    }

    return wallet;
  }

  async function getTokenState(symbol, walletAddress, spender) {
    const tokenInfo = ASSETS[symbol];

    const token = createTokenContract(
      tokenInfo.address,
      provider
    );

    const [decimals, balance, allowance] = await Promise.all([
      token.decimals(),
      token.balanceOf(walletAddress),
      spender
        ? token.allowance(walletAddress, spender)
        : Promise.resolve(0n)
    ]);

    if (Number(decimals) !== tokenInfo.decimals) {
      throw new ApiError(
        503,
        "TEXTILE_TOKEN_DECIMALS_MISMATCH",
        `The official ${symbol} token decimals do not match Celo Mainnet.`
      );
    }

    return {
      token,
      balance: BigInt(balance),
      allowance: BigInt(allowance)
    };
  }

  async function validateRequest(
    userId,
    { tokenIn, tokenOut, amountIn }
  ) {
    safeUserId(userId);
    validatePair(tokenIn, tokenOut);

    const amountInRaw = parseAmount(
      amountIn,
      ASSETS[tokenIn].decimals
    );

    await assertMainnet();

    const wallet = await getOwnedWallet(userId);

    const tokenState = await getTokenState(
      tokenIn,
      wallet.address
    );

    if (tokenState.balance < amountInRaw) {
      throw new ApiError(
        400,
        "INSUFFICIENT_TEXTILE_BALANCE",
        `Your ${tokenIn} balance is insufficient for this quote.`
      );
    }

    return {
      wallet,
      amountInRaw,
      tokenState
    };
  }

  function publicRecord(record) {
    return {
      quoteId: record._id.toString(),
      rfqId: record.rfqId,
      status: record.status,
      textileStatus: record.textileStatus,

      network: "celo",
      chainId: CELO_CHAIN_ID,

      tokenIn: record.tokenIn,
      tokenOut: record.tokenOut,

      amountIn: record.amountIn,
      amountInRaw: record.amountInRaw,

      buyAmount: formatHumanUnits(
        BigInt(record.buyAmountRaw),
        record.tokenOutDecimals
      ),

      buyAmountRaw: record.buyAmountRaw,

      feeAmount: formatHumanUnits(
        BigInt(record.feeAmountRaw),
        record.tokenInDecimals
      ),

      feeAmountRaw: record.feeAmountRaw,

      takerPays: formatHumanUnits(
        BigInt(record.takerPaysRaw),
        record.tokenInDecimals
      ),

      takerPaysRaw: record.takerPaysRaw,

      expiresAt: record.expiresAt,
      orderDeadline: record.orderDeadline,
      latestOrderDeadline: record.latestOrderDeadline,

      approvalStatus: record.approvalStatus,
      approvalResetStatus: record.approvalResetStatus,

      approvalTransactionHash: record.approvalTransactionHash,
      approvalResetTransactionHash:
        record.approvalResetTransactionHash,

      transactionHash: record.transactionHash,
      submitStatus: record.submitStatus,

      confirmedBlockNumber: record.confirmedBlockNumber,
      confirmedAt: record.confirmedAt,

      failureReason:
        record.failureReason ||
        record.approvalFailureReason ||
        null,

      createdAt: record.createdAt
    };
  }

  async function preview({
    userId,
    tokenIn,
    tokenOut,
    amountIn
  }) {
    const { wallet, amountInRaw } = await validateRequest(
      userId,
      { tokenIn, tokenOut, amountIn }
    );

    const result = await api.preview({
      chainId: CELO_CHAIN_ID,
      sellToken: ASSETS[tokenIn].address,
      buyToken: ASSETS[tokenOut].address,
      sellAmount: amountInRaw.toString()
    });

    const data = result?.data;

    if (
      !data ||
      !["preview", "no_quote"].includes(data.status)
    ) {
      throw new ApiError(
        502,
        "TEXTILE_INVALID_RESPONSE",
        "Textile returned an invalid preview response."
      );
    }

    if (data.status === "no_quote") {
      const balanceState = await getTokenState(
        tokenIn,
        wallet.address
      );

      return {
        status: "no_quote",
        reason:
          typeof data.reason === "string"
            ? data.reason
            : "no_valid_quote",
        availableSellAmount:
          data.availableSellAmount || null,
        balance: formatHumanUnits(
          balanceState.balance,
          ASSETS[tokenIn].decimals
        )
      };
    }

    const sellAmountRaw = parseRawAmount(
      data.sellAmount,
      "preview sell amount"
    );

    const buyAmountRaw = parseRawAmount(
      data.buyAmount,
      "preview buy amount"
    );

    if (sellAmountRaw !== amountInRaw) {
      throw new ApiError(
        502,
        "TEXTILE_INVALID_RESPONSE",
        "Textile preview does not match the requested amount."
      );
    }

    const balanceState = await getTokenState(
      tokenIn,
      wallet.address
    );

    return {
      status: "preview",
      tokenIn,
      tokenOut,

      sellAmount: formatHumanUnits(
        sellAmountRaw,
        ASSETS[tokenIn].decimals
      ),

      sellAmountRaw: sellAmountRaw.toString(),

      buyAmount: formatHumanUnits(
        buyAmountRaw,
        ASSETS[tokenOut].decimals
      ),

      buyAmountRaw: buyAmountRaw.toString(),

      feeAmountRaw:
        typeof data.feeAmount === "string"
          ? data.feeAmount
          : null,

      rateRay:
        typeof data.rateRay === "string"
          ? data.rateRay
          : null,

      availableSellAmount:
        typeof data.availableSellAmount === "string"
          ? data.availableSellAmount
          : null,

      balance: formatHumanUnits(
        balanceState.balance,
        ASSETS[tokenIn].decimals
      ),

      walletAddress: getAddress(wallet.address)
    };
  }

  async function requestQuote({
    userId,
    tokenIn,
    tokenOut,
    amountIn
  }) {
    const { wallet, amountInRaw } = await validateRequest(
      userId,
      { tokenIn, tokenOut, amountIn }
    );

    const result = await api.requestFirm({
      chainId: CELO_CHAIN_ID,
      sellToken: ASSETS[tokenIn].address,
      buyToken: ASSETS[tokenOut].address,
      sellAmount: amountInRaw.toString(),
      taker: getAddress(wallet.address)
    });

    const data = result?.data;

    if (data?.status === "no_quote") {
      return {
        status: "no_quote",
        reason:
          typeof data.reason === "string"
            ? data.reason
            : "no_valid_quote",
        availableSellAmount:
          typeof data.availableSellAmount === "string"
            ? data.availableSellAmount
            : null,
        retryAfterMs:
          Number.isSafeInteger(data.retryAfterMs)
            ? data.retryAfterMs
            : null
      };
    }

    const validated = validateFirmQuote(data, {
      walletAddress: wallet.address,
      tokenIn,
      tokenOut,
      amountInRaw,
      now: now()
    });

    const record = new Model({
      user: userId,
      wallet: wallet._id,

      network: "celo",
      chainId: CELO_CHAIN_ID,

      tokenIn,
      tokenOut,

      tokenInAddress: ASSETS[tokenIn].address,
      tokenOutAddress: ASSETS[tokenOut].address,

      tokenInDecimals: ASSETS[tokenIn].decimals,
      tokenOutDecimals: ASSETS[tokenOut].decimals,

      amountIn: formatHumanUnits(
        amountInRaw,
        ASSETS[tokenIn].decimals
      ),

      amountInRaw: amountInRaw.toString(),

      buyAmountRaw:
        validated.amounts.buyAmountRaw.toString(),

      feeAmountRaw:
        validated.amounts.feeAmountRaw.toString(),

      takerPaysRaw:
        validated.amounts.takerPaysRaw.toString(),

      rfqId: validated.rfqId,
      claimToken: validated.claimToken,

      takerAddress: validated.takerAddress,
      reactorAddress: validated.reactorAddress,
      spenderAddress: validated.spenderAddress,

      quoteData: validated.quoteData,
      transactionData: validated.transactionData,

      expiresAt: validated.expiresAt,
      orderDeadline: validated.orderDeadline,
      latestOrderDeadline: validated.latestOrderDeadline,

      status: "quoted",
      textileStatus: "quoted"
    });

    await record.save();

    return {
      status: "quoted",
      quote: publicRecord(record),

      review: {
        tokenIn,
        tokenOut,
        amountIn: record.amountIn,

        buyAmount: formatHumanUnits(
          validated.amounts.buyAmountRaw,
          ASSETS[tokenOut].decimals
        ),

        feeAmount: formatHumanUnits(
          validated.amounts.feeAmountRaw,
          ASSETS[tokenIn].decimals
        ),

        takerPays: formatHumanUnits(
          validated.amounts.takerPaysRaw,
          ASSETS[tokenIn].decimals
        ),

        expiresAt: record.expiresAt,
        orderDeadline: record.orderDeadline,
        latestOrderDeadline: record.latestOrderDeadline,

        walletAddress: record.takerAddress,
        spenderAddress: record.spenderAddress,
        network: "Celo Mainnet"
      }
    };
  }

  async function loadOwnedQuote(userId, quoteId) {
    safeUserId(userId);

    if (!mongoose.Types.ObjectId.isValid(quoteId)) {
      throw new ApiError(
        400,
        "INVALID_TEXTILE_QUOTE_ID",
        "A valid quote ID is required."
      );
    }

    const quote = await Model.findOne({
      _id: quoteId,
      user: userId
    }).select("+claimToken +quoteData +transactionData");

    if (!quote) {
      throw new ApiError(
        404,
        "TEXTILE_QUOTE_NOT_FOUND",
        "Textile quote not found."
      );
    }

    if (
      quote.network !== "celo" ||
      quote.chainId !== CELO_CHAIN_ID ||
      quote.tokenInAddress?.toLowerCase() !==
        ASSETS[quote.tokenIn]?.address ||
      quote.tokenOutAddress?.toLowerCase() !==
        ASSETS[quote.tokenOut]?.address
    ) {
      throw new ApiError(
        409,
        "TEXTILE_QUOTE_INVALID_STATE",
        "The saved Textile quote configuration is invalid."
      );
    }

    return quote;
  }

  function assertQuoteLive(quote) {
    if (
      quote.status === "expired" ||
      new Date(quote.expiresAt).getTime() <= now().getTime()
    ) {
      throw new ApiError(
        410,
        "TEXTILE_QUOTE_EXPIRED",
        "This Textile quote has expired. Request a new quote."
      );
    }

    if (
      quote.status !== "quoted" &&
      quote.status !== "approval_pending"
    ) {
      throw new ApiError(
        409,
        "TEXTILE_QUOTE_NOT_EXECUTABLE",
        "This Textile quote is no longer available for approval or execution."
      );
    }

    if (
      new Date(quote.orderDeadline).getTime() <= now().getTime() ||
      new Date(quote.latestOrderDeadline).getTime() <= now().getTime()
    ) {
      throw new ApiError(
        410,
        "TEXTILE_QUOTE_EXPIRED",
        "The signed Textile order has expired. Request a new quote."
      );
    }
  }

  async function getAllowance({ userId, quoteId }) {
    const quote = await loadOwnedQuote(userId, quoteId);

    assertQuoteLive(quote);
    await assertMainnet();

    const wallet = await WalletModel.findOne({
      _id: quote.wallet,
      user: userId,
      status: "active",
      network: "celo",
      chainId: CELO_CHAIN_ID
    });

    if (
      !wallet ||
      getAddress(wallet.address) !== getAddress(quote.takerAddress)
    ) {
      throw new ApiError(
        404,
        "TEXTILE_WALLET_NOT_FOUND",
        "The active quote wallet was not found."
      );
    }

    const state = await getTokenState(
      quote.tokenIn,
      wallet.address,
      quote.spenderAddress
    );

    const required = BigInt(quote.takerPaysRaw);

    if (state.balance < required) {
      throw new ApiError(
        400,
        "INSUFFICIENT_TEXTILE_BALANCE",
        `Your ${quote.tokenIn} balance is insufficient for the quoted debit.`
      );
    }

    const allowanceSufficient = state.allowance >= required;

    // Synchronize saved approval state only when the blockchain
    // already has enough allowance and no approval is processing.
    if (
      allowanceSufficient &&
      ["required", "failed"].includes(quote.approvalStatus) &&
      !["pending", "submitting"].includes(
        quote.approvalResetStatus
      )
    ) {
      await Model.updateOne(
        {
          _id: quote._id,
          user: userId,
          status: { $in: ["quoted", "approval_pending"] },
          approvalStatus: { $in: ["required", "failed"] },
          approvalResetStatus: {
            $nin: ["pending", "submitting"]
          }
        },
        {
          $set: {
            status: "quoted",
            approvalStatus: "not_required"
          }
        }
      );
    }

    const latest = await Model.findOne({
      _id: quote._id,
      user: userId
    });

    return {
      quoteId: quote._id.toString(),
      token: quote.tokenIn,
      tokenAddress: quote.tokenInAddress,
      spenderAddress: quote.spenderAddress,

      balanceRaw: state.balance.toString(),

      balance: formatHumanUnits(
        state.balance,
        quote.tokenInDecimals
      ),

      currentAllowanceRaw: state.allowance.toString(),
      requiredAllowanceRaw: quote.takerPaysRaw,

      allowanceSufficient,
      approvalRequired: !allowanceSufficient,

      status: latest?.status || quote.status,
      approvalStatus: latest?.approvalStatus || quote.approvalStatus
    };
  }

  async function prepareApproval({ userId, quoteId }) {
    const allowance = await getAllowance({
      userId,
      quoteId
    });

    const quote = await loadOwnedQuote(userId, quoteId);

    if (!allowance.approvalRequired) {
      return {
        ...allowance,
        approvalStage: null,
        gasLimit: null,
        estimatedFeeCELO: null
      };
    }

    const current = BigInt(allowance.currentAllowanceRaw);

    const approvalStage =
      current > 0n ? "reset" : "approve";

    const amount =
      approvalStage === "reset"
        ? 0n
        : BigInt(quote.takerPaysRaw);

    const data = APPROVE_INTERFACE.encodeFunctionData(
      "approve",
      [quote.spenderAddress, amount]
    );

    const transaction = {
      to: quote.tokenInAddress,
      data,
      value: 0n,
      chainId: CELO_CHAIN_ID
    };

    let gasEstimate;
    let feeData;
    let celoBalance;

    try {
      [gasEstimate, feeData, celoBalance] = await Promise.all([
        provider.estimateGas({
          ...transaction,
          from: quote.takerAddress
        }),
        provider.getFeeData(),
        provider.getBalance(quote.takerAddress)
      ]);
    } catch (error) {
      throw new ApiError(
        503,
        "TEXTILE_APPROVAL_PREPARATION_FAILED",
        "Unable to prepare the Celo token approval transaction."
      );
    }

    const gasPrice =
      feeData.maxFeePerGas ?? feeData.gasPrice;

    if (!gasPrice || gasPrice <= 0n) {
      throw new ApiError(
        503,
        "GAS_PRICE_UNAVAILABLE",
        "Unable to retrieve Celo gas price."
      );
    }

    const gasLimit =
      (BigInt(gasEstimate) * 120n + 99n) / 100n;

    const estimatedFee = gasLimit * gasPrice;

    if (BigInt(celoBalance) < estimatedFee) {
      throw new ApiError(
        400,
        "INSUFFICIENT_CELO_FOR_APPROVAL",
        "Insufficient CELO to cover the approval transaction fee."
      );
    }

    return {
      ...allowance,
      approvalStage,
      approvalAmountRaw: amount.toString(),
      gasLimit: gasLimit.toString(),
      estimatedFeeCELO: formatEther(estimatedFee),

      approvalTransaction: {
        to: quote.tokenInAddress,
        data,
        value: "0",
        chainId: CELO_CHAIN_ID
      }
    };
  }

  async function reconcileApproval(quoteId) {
    const quote = await Model.findById(quoteId)
      .select("+claimToken +transactionData");

    if (!quote || quote.status !== "approval_pending") {
      return {
        status: quote?.status || "not_found"
      };
    }

    const stage =
      quote.approvalResetStatus === "pending"
        ? "reset"
        : "approve";

    const transactionHash =
      stage === "reset"
        ? quote.approvalResetTransactionHash
        : quote.approvalTransactionHash;

    if (!transactionHash) {
      return { status: quote.status };
    }

    const receipt = await provider.getTransactionReceipt(
      transactionHash
    );

    if (!receipt) {
      return {
        status: "approval_pending",
        transactionHash
      };
    }

    if (Number(receipt.status) !== 1) {
      await Model.updateOne(
        {
          _id: quote._id,
          status: "approval_pending",
          [stage === "reset"
            ? "approvalResetTransactionHash"
            : "approvalTransactionHash"]: transactionHash
        },
        {
          $set: {
            status:
              new Date(quote.expiresAt).getTime() <= now().getTime()
                ? "expired"
                : "quoted",

            ...(stage === "reset"
              ? { approvalResetStatus: "failed" }
              : { approvalStatus: "failed" }),

            approvalFailureReason:
              "The token approval transaction reverted.",

            failureReason:
              "The token approval transaction reverted.",

            failedAt: now()
          }
        }
      );

      return {
        status: "failed",
        transactionHash
      };
    }

    const wallet = await WalletModel.findOne({
      _id: quote.wallet,
      user: quote.user,
      status: "active"
    });

    if (!wallet) {
      return {
        status: "approval_pending",
        transactionHash
      };
    }

    const state = await getTokenState(
      quote.tokenIn,
      wallet.address,
      quote.spenderAddress
    );

    if (stage === "reset" && state.allowance !== 0n) {
      return {
        status: "approval_pending",
        transactionHash
      };
    }

    if (
      stage === "approve" &&
      state.allowance < BigInt(quote.takerPaysRaw)
    ) {
      return {
        status: "approval_pending",
        transactionHash
      };
    }

    const expired =
      new Date(quote.expiresAt).getTime() <= now().getTime();

    await Model.updateOne(
      {
        _id: quote._id,
        status: "approval_pending",
        [stage === "reset"
          ? "approvalResetTransactionHash"
          : "approvalTransactionHash"]: transactionHash
      },
      {
        $set: {
          status: expired ? "expired" : "quoted",

          ...(stage === "reset"
            ? {
                approvalResetStatus: "confirmed",
                approvalStatus: "required"
              }
            : {
                approvalStatus: "confirmed"
              }),

          ...(expired
            ? {
                failureReason:
                  "The quote expired after approval confirmed."
              }
            : {})
        }
      }
    );

    return {
      status: expired ? "expired" : "confirmed",
      transactionHash
    };
  }

  async function executeApproval({
    userId,
    quoteId,
    stage,
    confirmed
  }) {
    if (confirmed !== true) {
      throw new ApiError(
        400,
        "APPROVAL_CONFIRMATION_REQUIRED",
        "Explicit approval confirmation is required."
      );
    }

    if (!["reset", "approve"].includes(stage)) {
      throw new ApiError(
        400,
        "INVALID_APPROVAL_STAGE",
        "Approval stage must be reset or approve."
      );
    }

    const allowance = await getAllowance({
      userId,
      quoteId
    });

    if (allowance.allowanceSufficient) {
      return {
        ...allowance,
        approvalRequired: false,
        status: "quoted"
      };
    }

    const quote = await loadOwnedQuote(userId, quoteId);

    assertQuoteLive(quote);

    const currentAllowance = BigInt(
      allowance.currentAllowanceRaw
    );

    const expectedStage =
      currentAllowance > 0n ? "reset" : "approve";

    if (stage !== expectedStage) {
      throw new ApiError(
        409,
        "APPROVAL_STAGE_CHANGED",
        "The allowance changed. Prepare the current approval stage again."
      );
    }

    const amount =
      stage === "reset"
        ? 0n
        : BigInt(quote.takerPaysRaw);

    const filter = {
      _id: quote._id,
      user: userId,
      status: { $in: ["quoted", "approval_pending"] },
      expiresAt: { $gt: now() },

      ...(stage === "reset"
        ? {
            approvalResetStatus: {
              $nin: ["submitting", "pending"]
            }
          }
        : {
            approvalStatus: {
              $nin: ["submitting", "pending"]
            }
          })
    };

    const claim = await Model.findOneAndUpdate(
      filter,
      {
        $set: {
          status: "approval_pending",
          approvalStage: stage,

          ...(stage === "reset"
            ? { approvalResetStatus: "submitting" }
            : { approvalStatus: "submitting" }),

          approvalFailureReason: null
        }
      },
      { new: true }
    );

    if (!claim) {
      throw new ApiError(
        409,
        "APPROVAL_ALREADY_SUBMITTED",
        "An approval transaction is already being processed."
      );
    }

    try {
      const currentQuote = await loadOwnedQuote(
        userId,
        quoteId
      );

      assertQuoteLive(currentQuote);

      const network = await provider.getNetwork();

      if (Number(network.chainId) !== CELO_CHAIN_ID) {
        throw new ApiError(
          503,
          "WRONG_NETWORK",
          "Approval requires Celo Mainnet."
        );
      }

      const wallet = await WalletModel.findOne({
        _id: claim.wallet,
        user: userId,
        status: "active",
        network: "celo",
        chainId: CELO_CHAIN_ID
      });

      if (
        !wallet ||
        getAddress(wallet.address) !==
          getAddress(claim.takerAddress)
      ) {
        throw new ApiError(
          404,
          "TEXTILE_WALLET_NOT_FOUND",
          "The active quote wallet was not found."
        );
      }

      const state = await getTokenState(
        claim.tokenIn,
        wallet.address,
        claim.spenderAddress
      );

      if (state.balance < BigInt(claim.takerPaysRaw)) {
        throw new ApiError(
          400,
          "INSUFFICIENT_TEXTILE_BALANCE",
          `Your ${claim.tokenIn} balance is insufficient.`
        );
      }

      if (
        (stage === "reset" && state.allowance === 0n) ||
        (
          stage === "approve" &&
          state.allowance >= BigInt(claim.takerPaysRaw)
        )
      ) {
        await Model.updateOne(
          {
            _id: claim._id,
            status: "approval_pending",
            approvalStage: stage
          },
          {
            $set: {
              status: "quoted",

              ...(stage === "reset"
                ? { approvalResetStatus: "not_required" }
                : { approvalStatus: "not_required" })
            }
          }
        );

        return {
          ...await getAllowance({ userId, quoteId }),
          approvalRequired: false,
          approvalStage: null
        };
      }

      if (stage === "approve" && state.allowance > 0n) {
        throw new ApiError(
          409,
          "APPROVAL_RESET_REQUIRED",
          "The existing allowance must be reset before exact approval."
        );
      }

      const data = APPROVE_INTERFACE.encodeFunctionData(
        "approve",
        [claim.spenderAddress, amount]
      );

      const unsigned = {
        to: claim.tokenInAddress,
        data,
        value: 0n,
        chainId: CELO_CHAIN_ID
      };

      const [gasEstimate, feeData, nativeBalance] =
        await Promise.all([
          provider.estimateGas({
            ...unsigned,
            from: wallet.address
          }),
          provider.getFeeData(),
          provider.getBalance(wallet.address)
        ]);

      const gasPrice =
        feeData.maxFeePerGas ?? feeData.gasPrice;

      if (!gasPrice || gasPrice <= 0n) {
        throw new ApiError(
          503,
          "GAS_PRICE_UNAVAILABLE",
          "Unable to retrieve Celo gas price."
        );
      }

      const gasLimit =
        (BigInt(gasEstimate) * 120n + 99n) / 100n;

      const estimatedFee = gasLimit * gasPrice;

      if (BigInt(nativeBalance) < estimatedFee) {
        throw new ApiError(
          400,
          "INSUFFICIENT_CELO_FOR_APPROVAL",
          "Insufficient CELO to cover the approval transaction fee."
        );
      }

      const signer = await getSigner(userId, provider);

      if (
        getAddress(signer.address) !==
        getAddress(wallet.address)
      ) {
        throw new ApiError(
          500,
          "SIGNER_MISMATCH",
          "Signing wallet does not match the Textile quote wallet."
        );
      }

      const populated = await signer.populateTransaction({
        ...unsigned,
        gasLimit,
        gasPrice,
        chainId: CELO_CHAIN_ID
      });

      const signed = await signer.signTransaction(populated);

      const transactionHash = keccak256(signed).toLowerCase();

      const update =
        stage === "reset"
          ? {
              approvalResetStatus: "pending",
              approvalResetTransactionHash: transactionHash
            }
          : {
              approvalStatus: "pending",
              approvalTransactionHash: transactionHash
            };

      const saved = await Model.updateOne(
        {
          _id: claim._id,
          status: "approval_pending",
          approvalStage: stage
        },
        {
          $set: update
        }
      );

      if ((saved.modifiedCount ?? 0) !== 1) {
        throw new ApiError(
          409,
          "APPROVAL_STATE_CHANGED",
          "Approval state changed before submission."
        );
      }

      try {
        await provider.broadcastTransaction(signed);
      } catch (error) {
        // The transaction hash has already been saved.
        // Do not mark it failed or submit it again just because
        // the RPC response was uncertain.
        const receipt = await provider
          .getTransactionReceipt(transactionHash)
          .catch(() => null);

        if (!receipt) {
          return {
            quoteId,
            transactionHash,
            status: "approval_pending",
            approvalStage: stage
          };
        }
      }

      // Do not wait 30 seconds for confirmation here.
      // The frontend can poll getStatus() for reconciliation.
      const reconciliation = await reconcileApproval(
        claim._id
      );

      return {
        quoteId,
        transactionHash,
        status: reconciliation.status,
        approvalStage: stage
      };
    } catch (error) {
      const field =
        stage === "reset"
          ? "approvalResetStatus"
          : "approvalStatus";

      // Only release a claim that has not reached the
      // transaction-hash-persisted pending state.
      await Model.updateOne(
        {
          _id: claim._id,
          status: "approval_pending",
          approvalStage: stage,
          [field]: "submitting"
        },
        {
          $set: {
            status:
              new Date(claim.expiresAt).getTime() <= now().getTime()
                ? "expired"
                : "quoted",

            [field]: "required",

            approvalFailureReason:
              String(error.message || "Approval failed").slice(0, 300)
          }
        }
      );

      throw error;
    }
  }

  async function reconcileSwap(quoteId) {
    const quote = await Model.findById(quoteId);

    if (!quote || !quote.transactionHash) {
      return {
        status: quote?.status || "not_found"
      };
    }

    if (
      ["confirmed", "failed", "expired"].includes(quote.status)
    ) {
      return { status: quote.status };
    }

    const receipt = await provider.getTransactionReceipt(
      quote.transactionHash
    );

    if (!receipt) {
      return {
        status: "pending",
        transactionHash: quote.transactionHash
      };
    }

    if (Number(receipt.status) !== 1) {
      await Model.updateOne(
        {
          _id: quote._id,
          transactionHash: quote.transactionHash,
          status: { $in: ["executing", "pending"] }
        },
        {
          $set: {
            status: "failed",
            textileStatus: "failed",
            failureReason:
              "The Textile swap transaction reverted.",
            failedAt: now()
          }
        }
      );

      return {
        status: "failed",
        transactionHash: quote.transactionHash
      };
    }

    await Model.updateOne(
      {
        _id: quote._id,
        transactionHash: quote.transactionHash,
        status: { $in: ["executing", "pending"] }
      },
      {
        $set: {
          status: "confirmed",
          confirmedBlockNumber: Number(receipt.blockNumber),
          confirmedAt: now(),
          textileStatus: "filled",
          failureReason: null
        }
      }
    );

    return {
      status: "confirmed",
      transactionHash: quote.transactionHash,
      confirmedBlockNumber: Number(receipt.blockNumber)
    };
  }

  async function executeSwap({
    userId,
    quoteId,
    confirmed
  }) {
    if (confirmed !== true) {
      throw new ApiError(
        400,
        "SWAP_CONFIRMATION_REQUIRED",
        "Explicit confirmation is required before executing the Textile swap."
      );
    }

    const quote = await loadOwnedQuote(userId, quoteId);

    assertQuoteLive(quote);
    await assertMainnet();

    if (
      !new Set(["confirmed", "not_required"]).has(
        quote.approvalStatus
      )
    ) {
      const allowance = await getAllowance({
        userId,
        quoteId
      });

      if (!allowance.allowanceSufficient) {
        throw new ApiError(
          409,
          "TEXTILE_ALLOWANCE_INSUFFICIENT",
          "Confirm the exact token approval before executing this quote."
        );
      }
    }

    const wallet = await WalletModel.findOne({
      _id: quote.wallet,
      user: userId,
      status: "active",
      network: "celo",
      chainId: CELO_CHAIN_ID
    });

    if (
      !wallet ||
      getAddress(wallet.address) !== getAddress(quote.takerAddress)
    ) {
      throw new ApiError(
        404,
        "TEXTILE_WALLET_NOT_FOUND",
        "The active quote wallet was not found."
      );
    }

    const state = await getTokenState(
      quote.tokenIn,
      wallet.address,
      quote.spenderAddress
    );

    const amount = BigInt(quote.takerPaysRaw);

    if (state.balance < amount) {
      throw new ApiError(
        400,
        "INSUFFICIENT_TEXTILE_BALANCE",
        `Your ${quote.tokenIn} balance is insufficient.`
      );
    }

    if (state.allowance < amount) {
      throw new ApiError(
        409,
        "TEXTILE_ALLOWANCE_INSUFFICIENT",
        "The Textile spender allowance is insufficient."
      );
    }

    const swapData = quote.transactionData?.swap;

    if (
      !swapData ||
      swapData.to.toLowerCase() !==
        quote.spenderAddress.toLowerCase() ||
      swapData.chainId !== CELO_CHAIN_ID ||
      parseNativeValue(swapData.value, "swap") !== 0n
    ) {
      throw new ApiError(
        409,
        "TEXTILE_TRANSACTION_INVALID",
        "The saved Textile transaction failed destination or chain validation."
      );
    }

    validateHexData(swapData.data, "swap");

    const claim = await Model.findOneAndUpdate(
      {
        _id: quote._id,
        user: userId,
        status: "quoted",
        approvalStatus: {
          $in: ["confirmed", "not_required"]
        },
        transactionHash: null,
        expiresAt: { $gt: now() },
        orderDeadline: { $gt: now() },
        latestOrderDeadline: { $gt: now() }
      },
      {
        $set: {
          status: "executing",
          failureReason: null
        }
      },
      { new: true }
    );

    if (!claim) {
      throw new ApiError(
        409,
        "TEXTILE_QUOTE_NOT_EXECUTABLE",
        "The quote expired, was already executed, or is not approved."
      );
    }

    try {
      if (
        new Date(claim.expiresAt).getTime() <= now().getTime() ||
        new Date(claim.orderDeadline).getTime() <= now().getTime()
      ) {
        await Model.updateOne(
          {
            _id: claim._id,
            status: "executing"
          },
          {
            $set: {
              status: "expired",
              failedAt: now()
            }
          }
        );

        throw new ApiError(
          410,
          "TEXTILE_QUOTE_EXPIRED",
          "The quote expired before broadcast. Request a new quote."
        );
      }

      const transaction = {
        to: swapData.to,
        data: swapData.data,
        value: 0n,
        chainId: CELO_CHAIN_ID
      };

      const [estimate, feeData, nativeBalance] =
        await Promise.all([
          provider.estimateGas({
            ...transaction,
            from: wallet.address
          }),
          provider.getFeeData(),
          provider.getBalance(wallet.address)
        ]);

      const gasPrice =
        feeData.maxFeePerGas ?? feeData.gasPrice;

      if (!gasPrice || gasPrice <= 0n) {
        throw new ApiError(
          503,
          "GAS_PRICE_UNAVAILABLE",
          "Unable to retrieve Celo gas price."
        );
      }

      const gasLimit =
        (BigInt(estimate) * 120n + 99n) / 100n;

      if (
        BigInt(nativeBalance) <
        gasLimit * gasPrice
      ) {
        throw new ApiError(
          400,
          "INSUFFICIENT_CELO_FOR_GAS",
          "Insufficient CELO to cover the Textile swap network fee."
        );
      }

      const signer = await getSigner(userId, provider);

      if (
        getAddress(signer.address) !==
        getAddress(wallet.address)
      ) {
        throw new ApiError(
          500,
          "SIGNER_MISMATCH",
          "Signing wallet does not match the Textile quote wallet."
        );
      }

      const populated = await signer.populateTransaction({
        ...transaction,
        gasLimit,
        gasPrice,
        chainId: CELO_CHAIN_ID
      });

      const signed = await signer.signTransaction(populated);

      const transactionHash = keccak256(signed).toLowerCase();

      // Save the hash before broadcasting. This prevents a retry
      // from accidentally creating a second transaction.
      const saved = await Model.updateOne(
        {
          _id: claim._id,
          user: userId,
          status: "executing",
          transactionHash: null
        },
        {
          $set: {
            transactionHash,
            status: "pending"
          }
        }
      );

      if ((saved.modifiedCount ?? 0) !== 1) {
        throw new ApiError(
          409,
          "TEXTILE_EXECUTION_STATE_CHANGED",
          "The Textile execution state changed before broadcast."
        );
      }

      let broadcastObserved = false;

      try {
        await provider.broadcastTransaction(signed);
        broadcastObserved = true;
      } catch (error) {
        // A broadcast error does not prove the transaction failed.
        // Check the known hash before deciding whether Textile
        // has received an on-chain transaction.
        const [receipt, transactionFound] = await Promise.all([
          provider
            .getTransactionReceipt(transactionHash)
            .catch(() => null),

          provider
            .getTransaction(transactionHash)
            .catch(() => null)
        ]);

        broadcastObserved = Boolean(
          receipt || transactionFound
        );
      }

      // Submit the saved hash to Textile only when the network
      // has acknowledged the transaction or returned it by hash.
      if (broadcastObserved) {
        const submissionQuote = await Model.findById(
          claim._id
        ).select("+claimToken");

        if (submissionQuote) {
          await reportTransaction(
            submissionQuote,
            transactionHash
          );
        }
      }

      // Do not wait 30 seconds for a receipt.
      // The status endpoint will reconcile confirmation.
      const reconciliation = await reconcileSwap(
        claim._id
      );

      return {
        quoteId: claim._id.toString(),
        transactionHash,
        status: reconciliation.status,
        network: "celo",
        chainId: CELO_CHAIN_ID
      };
    } catch (error) {
      // Only release a claim if no transaction hash was saved.
      // Once a hash exists, the outcome must be reconciled rather
      // than automatically submitting another transaction.
      await Model.updateOne(
        {
          _id: claim._id,
          status: "executing",
          transactionHash: null
        },
        {
          $set: {
            status:
              new Date(claim.expiresAt).getTime() <= now().getTime()
                ? "expired"
                : "quoted",

            failureReason:
              String(error.message || "Textile swap failed").slice(0, 300)
          }
        }
      );

      throw error;
    }
  }

  async function reportTransaction(quote, transactionHash) {
    try {
      const hash =
        transactionHash || quote.transactionHash;

      if (!hash) {
        return false;
      }

      const response = await api.submit(
        quote.rfqId,
        quote.claimToken,
        hash
      );

      const status = response?.data?.status;

      await Model.updateOne(
        {
          _id: quote._id,
          transactionHash: hash
        },
        {
          $set: {
            submitStatus: "submitted",

            ...(typeof status === "string"
              ? { textileStatus: status }
              : {})
          }
        }
      );

      return true;
    } catch (error) {
      await Model.updateOne(
        {
          _id: quote._id,
          transactionHash:
            transactionHash || quote.transactionHash
        },
        {
          $set: {
            submitStatus: "failed"
          }
        }
      );

      return false;
    }
  }

  async function getStatus({ userId, quoteId }) {
    const quote = await loadOwnedQuote(userId, quoteId);

    if (
      quote.approvalStatus === "pending" ||
      quote.approvalResetStatus === "pending"
    ) {
      await reconcileApproval(quote._id);
    } else if (
      ["executing", "pending"].includes(quote.status)
    ) {
      await reconcileSwap(quote._id);
    }

    const latest = await loadOwnedQuote(userId, quoteId);

    if (
      latest.transactionHash &&
      latest.submitStatus !== "submitted"
    ) {
      const [receipt, transaction] = await Promise.all([
        provider
          .getTransactionReceipt(latest.transactionHash)
          .catch(() => null),

        provider
          .getTransaction(latest.transactionHash)
          .catch(() => null)
      ]);

      if (receipt || transaction) {
        await reportTransaction(
          latest,
          latest.transactionHash
        );
      }
    }

    try {
      const status = await api.getStatus(
        latest.rfqId,
        latest.claimToken
      );

      const remoteStatus = status?.data?.status;

      if (
        [
          "quoted",
          "no_quote",
          "submitted",
          "filled",
          "failed",
          "expired"
        ].includes(remoteStatus)
      ) {
        await Model.updateOne(
          { _id: latest._id },
          {
            $set: {
              textileStatus: remoteStatus
            }
          }
        );

        if (
          !latest.transactionHash &&
          ["expired", "failed"].includes(remoteStatus)
        ) {
          await Model.updateOne(
            {
              _id: latest._id,
              status: "quoted"
            },
            {
              $set: {
                status: remoteStatus
              }
            }
          );
        }
      }
    } catch (error) {
      if (error.code !== "TEXTILE_API_UNAVAILABLE") {
        throw error;
      }
    }

    if (
      !latest.transactionHash &&
      latest.status === "quoted" &&
      new Date(latest.expiresAt).getTime() <= now().getTime()
    ) {
      await Model.updateOne(
        {
          _id: latest._id,
          status: "quoted"
        },
        {
          $set: {
            status: "expired",
            textileStatus: "expired"
          }
        }
      );
    }

    const finalRecord = await Model.findById(latest._id);

    return publicRecord(finalRecord);
  }

  async function getHistory(userId, limit = 20) {
    safeUserId(userId);

    const safeLimit = Math.min(
      50,
      Math.max(1, Number(limit) || 20)
    );

    const records = await Model.find({
      user: userId
    })
      .sort({ createdAt: -1 })
      .limit(safeLimit);

    return records.map(publicRecord);
  }

  async function reconcilePending() {
    const records = await Model.find({
      status: {
        $in: [
          "approval_pending",
          "executing",
          "pending"
        ]
      }
    }).select("_id status");

    for (const record of records) {
      try {
        if (record.status === "approval_pending") {
          await reconcileApproval(record._id);
        } else {
          await reconcileSwap(record._id);
        }
      } catch (error) {
        console.error(
          "Textile swap monitor reconciliation failed",
          {
            quoteId: record._id.toString(),
            error: error.message
          }
        );
      }
    }
  }

  return {
    preview,
    requestQuote,
    getAllowance,
    prepareApproval,
    executeApproval,
    executeSwap,
    getStatus,
    getHistory,
    reconcilePending
  };
}

const textileSwapService = createTextileSwapService();

module.exports = {
  ASSETS,
  REACTOR_ADDRESS,
  VAULT_ORDER_EXECUTOR_ADDRESS,
  validateFirmQuote,
  createTextileSwapService,
  textileSwapService
};
