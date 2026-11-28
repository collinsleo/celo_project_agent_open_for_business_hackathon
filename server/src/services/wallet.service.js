
const crypto = require("crypto");
const { Wallet: EthersWallet } = require("ethers");
const Wallet = require("../models/wallet.models");
const ApiError = require("../utils/api-error");

const ENCRYPTION_KEY = Buffer.from(
  process.env.WALLET_ENCRYPTION_KEY,
  "hex"
);

if (ENCRYPTION_KEY.length !== 32) {
  throw new Error("Wallet encryption key must be 32 bytes");
}

function encryptPrivateKey(privateKey) {
  const iv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    ENCRYPTION_KEY,
    iv
  );

  let encrypted = cipher.update(privateKey, "utf8", "hex");
  encrypted += cipher.final("hex");

  return {
    encryptedPrivateKey: encrypted,
    iv: iv.toString("hex"),
    authTag: cipher.getAuthTag().toString("hex")
  };
}

async function createWallet(userId) {
  // Check if user already has a wallet
  const existingWallet = await Wallet.findOne({
    user: userId
  });

  if (existingWallet) {
    throw new ApiError(409, "WALLET_ALREADY_EXISTS", "User already has a wallet");
  }

  // Generate a new blockchain wallet
  const newWallet = EthersWallet.createRandom();

  // Encrypt private key
  const encryptedData = encryptPrivateKey(
    newWallet.privateKey
  );

  // Save wallet information
  const wallet = await Wallet.create({
    user: userId,
    address: newWallet.address,
    ...encryptedData,
    network: "celo",
    chainId: 42220,
    walletType: "platform"
  });

  // Never return private key
  return {
    id: wallet._id,
    address: wallet.address,
    network: wallet.network,
    chainId: wallet.chainId,
    walletType: wallet.walletType,
    status: wallet.status
  };
}

async function getWallet(userId){
    
    const userWallet = await Wallet.findOne({user:userId});
    
    if(!userWallet){
       return null
    }

    return {
        address: userWallet.address,
        network: userWallet.network,
        status: userWallet.status
    }

}


function decryptPrivateKey({
  encryptedPrivateKey,
  iv,
  authTag
}) {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    ENCRYPTION_KEY,
    Buffer.from(iv, "hex")
  );

  decipher.setAuthTag(Buffer.from(authTag, "hex"));

  let decrypted = decipher.update(
    encryptedPrivateKey,
    "hex",
    "utf8"
  );

  decrypted += decipher.final("utf8");

  return decrypted;
}

async function getWalletSigner(userId, provider) {
  const wallet = await Wallet.findOne({
    user: userId
  }).select(
    "+encryptedPrivateKey +iv +authTag"
  );

  if (!wallet) {
    throw new ApiError(
      404,
      "WALLET_NOT_FOUND",
      "Wallet not found"
    );
  }

  if (wallet.status !== "active") {
    throw new ApiError(
      403,
      "WALLET_INACTIVE",
      "This wallet is not active"
    );
  }

  if (wallet.network !== "celo" || wallet.chainId !== 42220) {
    throw new ApiError(
      400,
      "UNSUPPORTED_NETWORK",
      "This wallet is not configured for Celo Mainnet"
    );
  }

  const privateKey = decryptPrivateKey({
    encryptedPrivateKey: wallet.encryptedPrivateKey,
    iv: wallet.iv,
    authTag: wallet.authTag
  });

  const signer = new EthersWallet(privateKey, provider);

  if (signer.address.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new ApiError(
      500,
      "WALLET_KEY_MISMATCH",
      "Wallet signing verification failed"
    );
  }

  return signer;
}
module.exports = {
  createWallet,
  getWallet,
  getWalletSigner
};
