const userService = require("../services/user.service");
const sendSuccess = require("../utils/api-response");

const register = async(req, res)=> {  
  const result = await userService.register(req.body);
  return sendSuccess(res, {
    statusCode: 201,
    message: "Account created successfully",
    data: result
  });
}

const login = async(req, res) => {
  const result = await userService.login(req.body);
  return sendSuccess(res, {
    message: "Login successful",
    data: result
  });
}

module.exports = { register, login };
