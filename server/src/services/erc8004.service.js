
const {
  JsonRpcProvider,
  Interface,
  isAddress
} = require("ethers");

const ERC8004Registration = require(
  "../models/erc8004-registration.models"
);

// Adjust this import if your wallet service has a different filename.
const { getWalletSigner } = require("./wallet.service");

const CHAIN_ID = 42220;

const RPC_URL =
  process.env.CELO_RPC_URL || "https://forno.celo.org";

const REGISTRY_ADDRESS =
  "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";

const AGENT_URI =
  process.env.ERC8004_AGENT_URI ||
  "https://celo-project-agent-open-for-busines.vercel.app/zeekpay-agent.json";

// Your existing hackathon attribution suffix.
const CELO_ATTRIBUTION_SUFFIX =
  "0x63656c6f5f613865336462326238653061110080218021802180218021802180218021";

const registryInterface = new Interface([
  "function register(string agentURI) returns (uint256 agentId)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)"
]);

const provider = new JsonRpcProvider(RPC_URL);

async function registerZeekPayAgent(userId) {
  if (!userId) {
    throw new Error("Authenticated user ID is required");
  }

  if (!isAddress(REGISTRY_ADDRESS)) {
    throw new Error("Invalid ERC-8004 registry address");
  }

  // Confirm network.
  const network = await provider.getNetwork();

  if (Number(network.chainId) !== CHAIN_ID) {
    throw new Error("RPC is not connected to Celo Mainnet");
  }

  // Check existing registration.
  const existing = await ERC8004Registration.findOne({
    user: userId,
    chainId: CHAIN_ID
  });

  if (existing?.status === "confirmed") {
    return {
      alreadyRegistered: true,
      agentId: existing.agentId,
      walletAddress: existing.walletAddress,
      transactionHash: existing.transactionHash,
      agentURI: existing.agentURI
    };
  }

  if (existing?.status === "pending") {
    throw new Error(
      "A registration is already pending for this account"
    );
  }

  // Use the existing authenticated user's wallet.
  const signer = await getWalletSigner(userId, provider);

  const walletAddress = signer.address;

  // Verify metadata is publicly accessible.
  const metadataResponse = await fetch(AGENT_URI);

  if (!metadataResponse.ok) {
    throw new Error(
      "Agent metadata URL is not publicly accessible"
    );
  }

  const metadata = await metadataResponse.json();

  if (
    metadata.type !==
    "https://eips.ethereum.org/EIPS/eip-8004#registration-v1"
  ) {
    throw new Error("Invalid ERC-8004 registration metadata");
  }

  // Check wallet balance.
  const balance = await provider.getBalance(walletAddress);

  if (balance === 0n) {
    throw new Error(
      "Your ZeekPay wallet needs CELO for registration gas fees"
    );
  }

  // Encode ERC-8004 register(agentURI).
  const encodedCall = registryInterface.encodeFunctionData(
    "register",
    [AGENT_URI]
  );

  // Append ERC-8021 attribution suffix.
  const transactionData =
    encodedCall + CELO_ATTRIBUTION_SUFFIX.slice(2);

  // Estimate gas including the attribution suffix.
  const estimatedGas = await provider.estimateGas({
    from: walletAddress,
    to: REGISTRY_ADDRESS,
    data: transactionData
  });

  const gasLimit = (estimatedGas * 120n) / 100n;

  const registration = existing
    ? await ERC8004Registration.findByIdAndUpdate(
        existing._id,
        {
          walletAddress,
          registryAddress: REGISTRY_ADDRESS,
          agentURI: AGENT_URI,
          status: "pending",
          transactionHash: null,
          agentId: null
        },
        { new: true }
      )
    : await ERC8004Registration.create({
        user: userId,
        walletAddress,
        chainId: CHAIN_ID,
        registryAddress: REGISTRY_ADDRESS,
        agentURI: AGENT_URI,
        status: "pending"
      });

  try {
    // Submit transaction.
    const tx = await signer.sendTransaction({
      to: REGISTRY_ADDRESS,
      data: transactionData,
      gasLimit
    });

    registration.transactionHash = tx.hash;
    await registration.save();

    // Wait for confirmation.
    const receipt = await tx.wait(1);

    if (!receipt || receipt.status !== 1) {
      throw new Error("ERC-8004 registration transaction failed");
    }

    // Extract Registered event.
    let agentId = null;

    for (const log of receipt.logs) {
      if (
        log.address.toLowerCase() !==
        REGISTRY_ADDRESS.toLowerCase()
      ) {
        continue;
      }

      try {
        const parsed = registryInterface.parseLog({
          topics: log.topics,
          data: log.data
        });

        if (parsed?.name === "Registered") {
          const eventOwner = parsed.args.owner;

          if (
            eventOwner.toLowerCase() !==
            walletAddress.toLowerCase()
          ) {
            continue;
          }

          if (parsed.args.agentURI !== AGENT_URI) {
            continue;
          }

          agentId = parsed.args.agentId.toString();
          break;
        }
      } catch {
        // Ignore unrelated registry events.
      }
    }

    if (!agentId) {
      throw new Error(
        "Transaction confirmed, but Registered event was not found. Check the transaction receipt."
      );
    }

    registration.agentId = agentId;
    registration.status = "confirmed";

    await registration.save();

    return {
      alreadyRegistered: false,
      agentId,
      walletAddress,
      transactionHash: tx.hash,
      agentURI: AGENT_URI,
      registryAddress: REGISTRY_ADDRESS,
      chainId: CHAIN_ID,
      explorerUrl: `https://celoscan.io/tx/${tx.hash}`
    };

  } catch (error) {
    // Preserve a pending record if the transaction was broadcast
    // but its final outcome is uncertain.
    if (!registration.transactionHash) {
      registration.status = "failed";
    }

    await registration.save();

    throw error;
  }
}

async function getAgentRegistration(userId) {
  return ERC8004Registration.findOne({
    user: userId,
    chainId: CHAIN_ID
  }).lean();
}

module.exports = {
  registerZeekPayAgent,
  getAgentRegistration
};