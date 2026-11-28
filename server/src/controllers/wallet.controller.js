const walletService = require("../services/wallet.service");
const celoService = require("../services/celo.services")
const sendSuccess = require("../utils/api-response");

async function getWallet(req, res) {
    const userId = req.user._id;
    
    const wallet = await walletService.getWallet(userId);
    
    return sendSuccess(res, {
        message: "wallet fetched successfully",
        data: {
            hasWallet: Boolean(wallet),
            wallet
        }
    });

}


async function createWallet(req, res) {
    
    const wallet = await walletService.createWallet(req.user._id);
    
    return sendSuccess(res, {
        message: "wallet created successfully",
        data: { wallet: wallet }
    });

}

async function getBalance(req, res) {

    const userId = req.user._id;
    
    const wallet = await walletService.getWallet(userId);
  
    const walletBalance = await celoService.getWalletBalances(wallet.address);
    
    return sendSuccess(res, {
        message: "wallet balance fetched successfully",
        data: { walletBalance: walletBalance }
    });

}

module.exports = {getWallet , createWallet, getBalance};
