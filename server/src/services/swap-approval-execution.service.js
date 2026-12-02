const {
  Contract,
  keccak256,
  formatEther,
  isAddress
} = require("ethers");
const mongoose = require("mongoose");

const Swap = require("../models/swap.models");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");
const walletService = require("./wallet.service");
const {
  celoProvider,
  CELO_CHAIN_ID
} = require("../config/celo.config");
const swapApprovalService = require("./swap-approval.service");

const ROUTER_ADDRESS = "0x5615CDAb10dc425a742d643d949a7F474C01abc4";
const ASSET_ADDRESSES = {
  CELO: "0x471EcE3750Da237f93B8E339c536989b8978a438",
  USDT: "0x48065fbbe25f71c9282ddf5e1cd6d6a887483d5e"
};
const ERC20_APPROVE_ABI = [
  "function approve(address spender, uint256 amount) returns (bool)"
];
const CELO_ATTRIBUTION_SUFFIX =
  "0x63656c6f5f613865336462326238653061110080218021802180218021802180218021";

function isAllowanceResetEnabled() {
  const setting = String(
    process.env.SWAP_ALLOWANCE_RESET_ENABLED ?? "true"
  ).toLowerCase();
  return !["false", "0", "off"].includes(setting);
}

function appendAttributionSuffix(data) {
  if (!data || data === "0x") {
    return CELO_ATTRIBUTION_SUFFIX;
  }
  return `${data}${CELO_ATTRIBUTION_SUFFIX.slice(2)}`;
}

function getErrorMessage(error) {
  return error.shortMessage || error.reason || error.message || String(error);
}

function isExpired(swap) {
  const expiresAt = new Date(swap.expiresAt).getTime();
  return !Number.isFinite(expiresAt) || expiresAt <= Date.now();
}

async function prepareApprovalTransaction({
  tokenAddress,
  amount,
  walletAddress
}) {
  const token = new Contract(
    tokenAddress,
    ERC20_APPROVE_ABI,
    celoProvider
  );
  let transaction;

  try {
    transaction = await token.approve.populateTransaction(
      ROUTER_ADDRESS,
      amount
    );
    transaction.data = appendAttributionSuffix(transaction.data);
  } catch (error) {
    throw new ApiError(
      503,
      "APPROVAL_TRANSACTION_PREPARATION_FAILED",
      `Unable to prepare the token approval transaction: ${getErrorMessage(error)}`
    );
  }

  let gasEstimate;
  try {
    gasEstimate = await celoProvider.estimateGas({
      ...transaction,
      from: walletAddress,
      chainId: CELO_CHAIN_ID
    });
  } catch (error) {
    throw new ApiError(
      503,
      "APPROVAL_GAS_ESTIMATION_FAILED",
      `Unable to estimate approval transaction gas: ${getErrorMessage(error)}`
    );
  }

  const gasLimit = (gasEstimate * 120n + 99n) / 100n;
  let feeData;
  try {
    feeData = await celoProvider.getFeeData();
  } catch (error) {
    throw new ApiError(
      503,
      "GAS_PRICE_UNAVAILABLE",
      `Unable to retrieve Celo network fee data: ${getErrorMessage(error)}`
    );
  }

  const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
  if (gasPrice === null || gasPrice === undefined || gasPrice <= 0n) {
    throw new ApiError(
      503,
      "GAS_PRICE_UNAVAILABLE",
      "Unable to retrieve Celo network gas price"
    );
  }

  const estimatedFeeWei = gasLimit * gasPrice;
  let celoBalanceWei;
  try {
    celoBalanceWei = await celoProvider.getBalance(walletAddress);
  } catch (error) {
    throw new ApiError(
      503,
      "BALANCE_UNAVAILABLE",
      `Unable to retrieve the wallet's CELO balance: ${getErrorMessage(error)}`
    );
  }

  if (celoBalanceWei < estimatedFeeWei) {
    throw new ApiError(
      400,
      "INSUFFICIENT_CELO_FOR_APPROVAL",
      "Insufficient CELO to cover the approval transaction fee"
    );
  }

  return {
    transaction,
    gasEstimate,
    gasLimit,
    gasPrice,
    estimatedFeeWei,
    estimatedFeeCELO: formatEther(estimatedFeeWei)
  };
}

async function getOwnedSwapAndWallet({ userId, swapId }) {
  const swap = await Swap.findOne({ _id: swapId, user: userId });
  if (!swap) {
    throw new ApiError(404, "SWAP_NOT_FOUND", "Swap not found");
  }

  const wallet = await Wallet.findOne({
    _id: swap.wallet,
    user: userId
  });
  if (!wallet) {
    throw new ApiError(
      404,
      "SWAP_WALLET_NOT_FOUND",
      "The wallet associated with this swap was not found"
    );
  }
  if (wallet.status !== "active") {
    throw new ApiError(
      403,
      "WALLET_INACTIVE",
      "The wallet associated with this swap is not active"
    );
  }
  if (
    wallet.network !== "celo" ||
    wallet.chainId !== CELO_CHAIN_ID ||
    swap.network !== "celo" ||
    swap.chainId !== CELO_CHAIN_ID
  ) {
    throw new ApiError(
      400,
      "UNSUPPORTED_NETWORK",
      "The swap wallet must be active on Celo Mainnet"
    );
  }
  if (
    typeof wallet.address !== "string" ||
    !isAddress(wallet.address)
  ) {
    throw new ApiError(
      500,
      "INVALID_WALLET_ADDRESS",
      "The wallet associated with this swap has an invalid address"
    );
  }

  return { swap, wallet };
}

function getClaimFilter({ userId, swapId, stage }) {
  const base = {
    _id: swapId,
    user: userId,
    status: { $in: ["prepared", "approval_pending"] },
    expiresAt: { $gt: new Date() }
  };

  if (stage === "reset") {
    return {
      ...base,
      $and: [
        {
          approvalStatus: {
            $nin: ["submitting", "pending"]
          }
        }
      ],
      $or: [
        {
          approvalResetStatus: {
            $in: ["not_required", "required"]
          }
        },
        { approvalResetStatus: { $exists: false } }
      ]
    };
  }

  return {
    ...base,
    $and: [
      {
        approvalResetStatus: {
          $nin: ["submitting", "pending"]
        }
      }
    ],
    $or: [
      {
        approvalStatus: {
          $in: ["not_checked", "not_required", "required"]
        }
      },
      { approvalStatus: { $exists: false } }
    ]
  };
}

async function releaseUnsubmittedClaim({ swap, stage, error }) {
  const message = String(getErrorMessage(error)).slice(0, 500);
  const expired = error.code === "SWAP_EXPIRED";
  const set = {
    status: expired
      ? "expired"
      : stage === "approve" && swap.approvalResetStatus === "confirmed"
        ? "approval_pending"
        : "prepared",
    failureStage: null,
    ...(expired ? { expiredAt: new Date() } : {})
  };

  if (stage === "reset") {
    set.approvalResetStatus = "required";
    set.approvalResetFailureReason = message;
  } else {
    set.approvalStatus = "required";
    set.approvalFailureReason = message;
  }

  await Swap.updateOne(
    {
      _id: swap._id,
      status: "approval_pending",
      ...(stage === "reset"
        ? { approvalResetStatus: "submitting" }
        : { approvalStatus: "submitting" })
    },
    { $set: set }
  );
}

async function markAllowanceSufficient({
  swap,
  userId,
  currentAllowance,
  requiredAllowance
}) {
  const baseFilter = {
    _id: swap._id,
    user: userId,
    status: { $in: ["prepared", "approval_pending"] },
    expiresAt: { $gt: new Date() },
    $and: [
      { approvalStatus: { $nin: ["pending", "submitting"] } },
      { approvalResetStatus: { $nin: ["pending", "submitting"] } }
    ]
  };
  let updateResult = await Swap.updateOne(
    { ...baseFilter, approvalStatus: "confirmed" },
    { $set: { status: "prepared" } }
  );
  let matched = updateResult.matchedCount ?? updateResult.modifiedCount;

  if (matched !== 1) {
    updateResult = await Swap.updateOne(
      { ...baseFilter, approvalStatus: { $ne: "confirmed" } },
      {
        $set: {
          status: "prepared",
          approvalStatus: "not_required"
        }
      }
    );
    matched = updateResult.matchedCount ?? updateResult.modifiedCount;
  }

  if (matched !== 1) {
    throw new ApiError(
      409,
      "SWAP_APPROVAL_STATE_CHANGED",
      "Swap approval state changed before it could be marked ready"
    );
  }

  return {
    approvalRequired: false,
    swapId: swap._id.toString(),
    allowanceSufficient: true,
    currentAllowanceRaw: currentAllowance.toString(),
    requiredAllowanceRaw: requiredAllowance.toString(),
    status: "prepared",
    message: "Current allowance is sufficient; no approval transaction is needed."
  };
}

async function executeSwapApproval({
  userId,
  swapId,
  stage,
  confirmed
}) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    throw new ApiError(400, "INVALID_USER_ID", "A valid user ID is required");
  }
  if (!mongoose.Types.ObjectId.isValid(swapId)) {
    throw new ApiError(400, "INVALID_SWAP_ID", "A valid swap ID is required");
  }
  if (!["reset", "approve"].includes(stage)) {
    throw new ApiError(
      400,
      "INVALID_APPROVAL_STAGE",
      "Approval stage must be reset or approve"
    );
  }
  if (confirmed !== true) {
    throw new ApiError(
      400,
      "APPROVAL_CONFIRMATION_REQUIRED",
      "Explicit confirmation is required before submitting an approval transaction"
    );
  }

  const allowance = await swapApprovalService.checkSwapAllowance({
    userId,
    swapId
  });
  const { swap, wallet } = await getOwnedSwapAndWallet({ userId, swapId });

  if (
    swap.approvalStatus === "pending" ||
    swap.approvalStatus === "submitting" ||
    swap.approvalResetStatus === "pending" ||
    swap.approvalResetStatus === "submitting"
  ) {
    throw new ApiError(
      409,
      "SWAP_APPROVAL_PENDING",
      "An approval transaction is already being processed"
    );
  }

  const currentAllowance = BigInt(allowance.currentAllowanceRaw);
  const requiredAllowance = BigInt(swap.amountInRaw);

  if (currentAllowance >= requiredAllowance) {
    return markAllowanceSufficient({
      swap,
      userId,
      currentAllowance,
      requiredAllowance
    });
  }

  if (stage === "reset") {
    if (!isAllowanceResetEnabled()) {
      throw new ApiError(
        409,
        "ALLOWANCE_RESET_DISABLED",
        "Allowance reset is disabled for this deployment"
      );
    }
    if (currentAllowance === 0n) {
      throw new ApiError(
        409,
        "ALLOWANCE_RESET_NOT_REQUIRED",
        "The current allowance is zero; submit the exact-amount approval instead"
      );
    }
    if (swap.approvalResetStatus === "confirmed") {
      throw new ApiError(
        409,
        "ALLOWANCE_RESET_ALREADY_CONFIRMED",
        "The allowance changed after its reset was confirmed. Prepare a new swap quote before retrying approval."
      );
    }
  } else {
    if (currentAllowance > 0n) {
      throw new ApiError(
        409,
        "ALLOWANCE_RESET_REQUIRED",
        "The nonzero allowance must be reset to zero before approving the exact amount"
      );
    }
    if (
      ["pending", "submitting"].includes(swap.approvalResetStatus)
    ) {
      throw new ApiError(
        409,
        "ALLOWANCE_RESET_PENDING",
        "Wait for the allowance reset transaction to be confirmed before approving the exact amount"
      );
    }
  }

  let network;
  try {
    network = await celoProvider.getNetwork();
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
      `Approval execution requires Celo Mainnet (chain ID ${CELO_CHAIN_ID})`
    );
  }

  const amount = stage === "reset" ? 0n : requiredAllowance;
  const tokenAddress = ASSET_ADDRESSES[swap.tokenIn];
  if (
    !tokenAddress ||
    swap.tokenInAddress.toLowerCase() !== tokenAddress.toLowerCase()
  ) {
    throw new ApiError(
      400,
      "INVALID_SWAP_TOKEN",
      "Swap input token is not a supported canonical Celo asset"
    );
  }

  const prepared = await prepareApprovalTransaction({
    tokenAddress,
    amount,
    walletAddress: wallet.address
  });

  const refreshedAllowance = await swapApprovalService.checkSwapAllowance({
    userId,
    swapId
  });
  const latestAllowance = BigInt(refreshedAllowance.currentAllowanceRaw);
  if (latestAllowance >= requiredAllowance) {
    return markAllowanceSufficient({
      swap,
      userId,
      currentAllowance: latestAllowance,
      requiredAllowance
    });
  }
  if (stage === "reset" && latestAllowance === 0n) {
    throw new ApiError(
      409,
      "ALLOWANCE_RESET_NOT_REQUIRED",
      "The current allowance is now zero; submit the exact-amount approval instead"
    );
  }
  if (stage === "approve" && latestAllowance > 0n) {
    throw new ApiError(
      409,
      "ALLOWANCE_RESET_REQUIRED",
      "The nonzero allowance must be reset to zero before approving the exact amount"
    );
  }

  if (isExpired(swap)) {
    throw new ApiError(
      410,
      "SWAP_EXPIRED",
      "The swap quote has expired. Prepare a new swap quote."
    );
  }

  const claim = await Swap.findOneAndUpdate(
    getClaimFilter({ userId, swapId, stage }),
    {
      $set: {
        status: "approval_pending",
        ...(stage === "reset"
          ? {
              approvalResetStatus: "submitting",
              approvalResetAmountRaw: "0",
              approvalResetFailureReason: null
            }
          : {
              approvalStatus: "submitting",
              approvalAmountRaw: requiredAllowance.toString(),
              approvalFailureReason: null
            })
      }
    },
    { returnDocument: "after" }
  );

  if (!claim) {
    throw new ApiError(
      409,
      "SWAP_APPROVAL_STATE_CHANGED",
      "The swap approval state changed. Check its current status before continuing."
    );
  }

  let hashPersisted = false;
  let persistedTransactionHash = null;
  try {
    const signer = await walletService.getWalletSigner(userId, celoProvider);
    if (signer.address.toLowerCase() !== wallet.address.toLowerCase()) {
      throw new ApiError(
        500,
        "SIGNER_MISMATCH",
        "Signing wallet does not match the swap wallet"
      );
    }

    if (isExpired(claim)) {
      throw new ApiError(
        410,
        "SWAP_EXPIRED",
        "The swap quote has expired. Prepare a new swap quote."
      );
    }

    const populatedTransaction = await signer.populateTransaction({
      to: tokenAddress,
      data: prepared.transaction.data,
      value: 0n,
      gasLimit: prepared.gasLimit,
      gasPrice: prepared.gasPrice,
      chainId: CELO_CHAIN_ID
    });
    const signedTransaction = await signer.signTransaction(
      populatedTransaction
    );
    const transactionHash = keccak256(signedTransaction).toLowerCase();
    persistedTransactionHash = transactionHash;

    if (isExpired(claim)) {
      throw new ApiError(
        410,
        "SWAP_EXPIRED",
        "The swap quote has expired. Prepare a new swap quote."
      );
    }

    const hashUpdate = stage === "reset"
      ? {
          approvalResetTransactionHash: transactionHash,
          approvalResetStatus: "pending",
          approvalResetSubmittedAt: new Date()
        }
      : {
          approvalTransactionHash: transactionHash,
          approvalStatus: "pending",
          approvalSubmittedAt: new Date()
        };
    const hashFilter = {
      _id: claim._id,
      user: userId,
      status: "approval_pending",
      ...(stage === "reset"
        ? { approvalResetStatus: "submitting" }
        : { approvalStatus: "submitting" })
    };
    const hashResult = await Swap.updateOne(
      hashFilter,
      { $set: hashUpdate }
    );
    if (hashResult.modifiedCount !== 1) {
      persistedTransactionHash = null;
      throw new ApiError(
        409,
        "SWAP_APPROVAL_STATE_CHANGED",
        "Unable to persist the approval transaction hash before broadcast"
      );
    }
    hashPersisted = true;

    try {
      const response = await celoProvider.broadcastTransaction(
        signedTransaction
      );
      if (response.hash.toLowerCase() !== transactionHash) {
        console.error(
          "Approval broadcast hash differs from the persisted signed transaction hash",
          { swapId: claim._id.toString(), transactionHash }
        );
      }
    } catch (error) {
      let reconciled = false;
      try {
        await celoProvider.getTransactionReceipt(transactionHash);
        await celoProvider.getTransaction(transactionHash);
        await swapApprovalService.reconcileSwapApprovalTransaction(
          claim._id
        );
        reconciled = true;
      } catch (reconciliationError) {
        console.error(
          "Unable to reconcile an uncertain approval broadcast",
          {
            swapId: claim._id.toString(),
            transactionHash,
            error: getErrorMessage(reconciliationError)
          }
        );
      }

      if (!reconciled) {
        console.error("Approval broadcast outcome is uncertain", {
          swapId: claim._id.toString(),
          transactionHash,
          error: getErrorMessage(error)
        });
      }
    }

    try {
      await celoProvider.waitForTransaction(transactionHash, 1, 30000);
      const reconciliation =
        await swapApprovalService.reconcileSwapApprovalTransaction(
          claim._id
        );
      if (reconciliation.status === "pending") {
        console.error("Approval receipt is awaiting reconciliation", {
          swapId: claim._id.toString(),
          transactionHash
        });
      }
    } catch (error) {
      try {
        const reconciliation =
          await swapApprovalService.reconcileSwapApprovalTransaction(
            claim._id
          );
        if (reconciliation.status === "pending") {
          console.error("Approval receipt is awaiting reconciliation", {
            swapId: claim._id.toString(),
            transactionHash,
            error: getErrorMessage(error)
          });
        }
      } catch (reconciliationError) {
        console.error("Approval receipt is awaiting reconciliation", {
          swapId: claim._id.toString(),
          transactionHash,
          error: getErrorMessage(reconciliationError),
          waitError: getErrorMessage(error)
        });
      }
    }

    const latestSwap = await Swap.findOne({
      _id: claim._id,
      user: userId
    }).select(
      "status approvalStatus approvalResetStatus approvalTransactionHash approvalResetTransactionHash"
    );
    let message;
    if (latestSwap?.status === "failed") {
      message = "Approval failed. The swap was not executed.";
    } else if (latestSwap?.status === "expired") {
      message = "The quote expired during approval. Prepare a new swap quote; the swap was not executed.";
    } else if (
      stage === "reset" &&
      latestSwap?.approvalResetStatus === "confirmed"
    ) {
      message = "Allowance reset confirmed. Explicitly approve the exact swap amount as a separate transaction.";
    } else if (
      stage === "approve" &&
      latestSwap?.approvalStatus === "confirmed"
    ) {
      message = "Exact allowance verified on-chain. The swap remains unexecuted.";
    } else {
      message = stage === "reset"
        ? "Allowance reset submitted. Wait for its confirmed receipt before approving the exact swap amount."
        : "Exact-amount approval submitted. Wait for its confirmed receipt before executing the swap.";
    }

    return {
      approvalRequired: true,
      swapId: claim._id.toString(),
      approvalStage: stage,
      approvalAmountRaw: amount.toString(),
      routerAddress: ROUTER_ADDRESS,
      transactionHash,
      status: latestSwap?.status || "approval_pending",
      approvalStatus: latestSwap?.approvalStatus,
      approvalResetStatus: latestSwap?.approvalResetStatus,
      reconciliationRequired: stage === "reset"
        ? latestSwap?.approvalResetStatus === "pending"
        : latestSwap?.approvalStatus === "pending",
      message
    };
  } catch (error) {
    if (!hashPersisted) {
      await releaseUnsubmittedClaim({ swap: claim, stage, error });
      throw error;
    }

    try {
      await swapApprovalService.reconcileSwapApprovalTransaction(claim._id);
    } catch (reconciliationError) {
      console.error("Approval transaction requires reconciliation", {
        swapId: claim._id.toString(),
        error: getErrorMessage(reconciliationError)
      });
    }

    return {
      approvalRequired: true,
      swapId: claim._id.toString(),
      approvalStage: stage,
      transactionHash:
        persistedTransactionHash,
      status: "approval_pending",
      reconciliationRequired: true,
      message: "The transaction hash is saved. Its on-chain outcome is being reconciled; do not retry this approval."
    };
  }
}

module.exports = {
  executeSwapApproval
};
