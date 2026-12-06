
const ApiError = require("../utils/api-error");

const BASE_URL = "https://api.textilecredit.com/v2";
const FIRM_REQUEST_TIMEOUT_MS = 75_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

function normalizeTextileError(status, payload = {}, requestId) {
  const providerError = payload?.error || {};
  const reason = providerError.details?.reason;
  const details = requestId ? { requestId } : undefined;

  if (reason === "insufficient_funds") {
    return new ApiError(
      400,
      "TEXTILE_INSUFFICIENT_BALANCE",
      "The wallet balance is not sufficient for this Textile quote.",
      details
    );
  }

  if (status === 401 || status === 403) {
    return new ApiError(
      503,
      "TEXTILE_AUTH_FAILED",
      "Textile FX credentials are missing or do not have the required RFQ access.",
      details
    );
  }

  if (status === 404) {
    return new ApiError(
      404,
      "TEXTILE_RFQ_NOT_FOUND",
      "The Textile RFQ was not found or is no longer accessible.",
      details
    );
  }

  if (status === 409) {
    return new ApiError(
      409,
      "TEXTILE_RFQ_CONFLICT",
      "The Textile RFQ is no longer in a state that allows this request.",
      details
    );
  }

  if (status === 429 || status >= 500) {
    return new ApiError(
      503,
      "TEXTILE_API_UNAVAILABLE",
      "Textile FX is temporarily unavailable. Please try again.",
      details
    );
  }

  return new ApiError(
    400,
    "TEXTILE_API_REJECTED",
    "Textile FX rejected the request. Check the amount and supported corridor.",
    details
  );
}

function getSafeNetworkErrorCode(error) {
  const allowedCodes = [
    "ECONNREFUSED",
    "ECONNRESET",
    "ECONNABORTED",
    "ETIMEDOUT",
    "ENOTFOUND",
    "EAI_AGAIN",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_HEADERS_TIMEOUT",
    "UND_ERR_SOCKET"
  ];

  const code = error?.cause?.code || error?.code;

  return allowedCodes.includes(code) ? code : "NETWORK_ERROR";
}

function createTextileFxApi({
  fetchImpl = globalThis.fetch,
  getApiKey = () => process.env.TEXTILE_API_KEY,
  baseUrl = BASE_URL,
  firmRequestTimeoutMs = FIRM_REQUEST_TIMEOUT_MS
} = {}) {
  const normalizedBaseUrl = String(baseUrl || BASE_URL).replace(/\/+$/, "");

  async function request(
    path,
    {
      method = "GET",
      body,
      claimToken,
      timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
      includeApiKey = true
    } = {}
  ) {
    if (typeof fetchImpl !== "function") {
      throw new ApiError(
        503,
        "TEXTILE_FETCH_UNAVAILABLE",
        "This server does not have a working fetch implementation."
      );
    }

    const apiKey = getApiKey()?.trim();

    const headers = {
      Accept: "application/json"
    };

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    if (includeApiKey && apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    if (claimToken) {
      headers["X-Rfq-Claim"] = claimToken;
    }

    const controller = new AbortController();

    let timedOut = false;

    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    let response;

    try {
      response = await fetchImpl(`${normalizedBaseUrl}${path}`, {
        method,
        headers,
        ...(body === undefined
          ? {}
          : { body: JSON.stringify(body) }),
        signal: controller.signal
      });
    } catch (error) {
      const errorCode = getSafeNetworkErrorCode(error);

      console.error("[TEXTILE API] Request failed:", {
        method,
        path,
        errorCode,
        timedOut,
        errorName: error?.name
      });

      if (timedOut) {
        throw new ApiError(
          503,
          "TEXTILE_REQUEST_TIMEOUT",
          "Textile FX took too long to respond. Please try again.",
          { timeoutMs }
        );
      }

      throw new ApiError(
        503,
        "TEXTILE_API_UNAVAILABLE",
        "Unable to connect to Textile FX. Check the server connection and try again.",
        { errorCode }
      );
    } finally {
      clearTimeout(timeout);
    }

    const requestId =
      response.headers?.get?.("X-Request-Id") || null;

    let responseText;
    let payload = null;

    try {
      responseText = await response.text();

      if (responseText) {
        payload = JSON.parse(responseText);
      }
    } catch (error) {
      console.error("[TEXTILE API] Invalid response:", {
        method,
        path,
        status: response.status,
        requestId
      });

      if (!response.ok) {
        throw normalizeTextileError(
          response.status,
          {},
          requestId
        );
      }

      throw new ApiError(
        502,
        "TEXTILE_INVALID_RESPONSE",
        "Textile FX returned an invalid response.",
        requestId ? { requestId } : undefined
      );
    }

    if (!response.ok) {
      console.error("[TEXTILE API] Provider rejected request:", {
        method,
        path,
        status: response.status,
        requestId,
        providerCode: payload?.error?.code || null,
        providerReason: payload?.error?.details?.reason || null
      });

      throw normalizeTextileError(
        response.status,
        payload,
        requestId
      );
    }

    if (
      !payload ||
      !payload.data ||
      typeof payload.data !== "object" ||
      Array.isArray(payload.data)
    ) {
      throw new ApiError(
        502,
        "TEXTILE_INVALID_RESPONSE",
        "Textile FX returned an invalid response.",
        requestId ? { requestId } : undefined
      );
    }

    return {
      data: payload.data,
      requestId: requestId || payload?.error?.request_id || null
    };
  }

  function requireApiKey() {
    const apiKey = getApiKey()?.trim();

    if (!apiKey) {
      throw new ApiError(
        503,
        "TEXTILE_NOT_CONFIGURED",
        "Textile FX is not configured on this server."
      );
    }

    if (!apiKey.startsWith("tx_live_")) {
      throw new ApiError(
        503,
        "TEXTILE_LIVE_KEY_REQUIRED",
        "Textile FX Celo Mainnet requires a live Textile API key."
      );
    }
  }

  return {
    preview({ chainId, sellToken, buyToken, sellAmount }) {
      return request("/rfq/preview", {
        method: "POST",
        timeoutMs: firmRequestTimeoutMs,
        includeApiKey: false,
        body: {
          chainId,
          sellToken,
          buyToken,
          sellAmount
        }
      });
    },

    requestFirm({ chainId, sellToken, buyToken, sellAmount, taker }) {
      requireApiKey();

      return request("/rfq/request", {
        method: "POST",
        timeoutMs: firmRequestTimeoutMs,
        body: {
          chainId,
          sellToken,
          buyToken,
          sellAmount,
          taker
        }
      });
    },

    getStatus(rfqId, claimToken) {
      return request(`/rfq/${encodeURIComponent(rfqId)}`, {
        claimToken
      });
    },

    submit(rfqId, claimToken, txHash) {
      return request(
        `/rfq/${encodeURIComponent(rfqId)}/submit`,
        {
          method: "POST",
          claimToken,
          body: { txHash }
        }
      );
    }
  };
}

const textileFxApi = createTextileFxApi();

module.exports = {
  BASE_URL,
  FIRM_REQUEST_TIMEOUT_MS,
  createTextileFxApi,
  textileFxApi
};
