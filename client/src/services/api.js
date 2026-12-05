import axios from 'axios'

export const AUTH_TOKEN_KEY = 'zeekpay.auth.token'
export const AUTH_USER_KEY = 'zeekpay.auth.user'

const baseURL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api').replace(/\/+$/, '')
let agentChatSessionToken = null

export function setAgentChatSessionToken(token) {
  agentChatSessionToken = typeof token === 'string' && token ? token : null
}

export function getAgentChatSessionToken() {
  return agentChatSessionToken
}

export const api = axios.create({
  baseURL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
})

api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem(AUTH_TOKEN_KEY)
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  const url = config.url || ''
  if ((url.startsWith('/agent/') || url === '/agent-security/chat/refresh') && agentChatSessionToken) {
    config.headers['X-Agent-Chat-Session'] = agentChatSessionToken
  }
  return config
})

api.interceptors.response.use(
  (response) => {
    const refreshedChatSession = response.headers?.['x-agent-chat-session']
    if (refreshedChatSession) setAgentChatSessionToken(refreshedChatSession)
    if (response.config?.url === '/agent-security/chat/unlock') {
      setAgentChatSessionToken(response.data?.data?.chatSessionToken)
    }
    return response
  },
  (error) => {
    const status = error?.response?.status
    const url = error?.config?.url || ''
    if (status === 423 && error?.response?.data?.error?.code === 'AGENT_CHAT_LOCKED') {
      setAgentChatSessionToken(null)
      window.dispatchEvent(new CustomEvent('zeekpay:agent-locked'))
    }
    if (status === 401 && !url.startsWith('/agent-security/')) {
      sessionStorage.removeItem(AUTH_TOKEN_KEY)
      sessionStorage.removeItem(AUTH_USER_KEY)
      window.dispatchEvent(new CustomEvent('zeekpay:unauthorized'))
    }
    return Promise.reject(error)
  },
)

export const authApi = {
  async register(payload) {
    const response = await api.post('/auth/register', payload)
    return response.data
  },
  async login(payload) {
    const response = await api.post('/auth/login', payload)
    return response.data
  },
}

export const walletApi = {
  async getMine(config = {}) {
    const response = await api.get('/wallet/me', config)
    return response.data
  },
  async getBalances(config = {}) {
    return api.get('/wallet/balance', config)
  },
  async create() {
    const response = await api.post('/wallet/create')
    return response.data
  },
}

export const userApi = {
  async getMe(config = {}) {
    const response = await api.get('/users/me', config)
    return response.data
  },
  async checkUsernameAvailability(username, config = {}) {
    const response = await api.get('/users/username/availability', {
      ...config,
      params: { ...config.params, username },
    })
    return response.data
  },
  async updateUsername(username) {
    const response = await api.patch('/users/me/username', { username })
    return response.data
  },
  async getAgentPasswordStatus(config = {}) {
    const response = await api.get('/agent-security/password', config)
    return response.data
  },
  async createAgentPassword(payload) {
    const response = await api.post('/agent-security/password', payload)
    return response.data
  },
  async changeAgentPassword(payload) {
    const response = await api.patch('/agent-security/password', payload)
    return response.data
  },
}

export const agentSecurityApi = {
  async unlockChat(password) {
    const response = await api.post('/agent-security/chat/unlock', { password })
    return response.data
  },
  async refreshChat() {
    const response = await api.post('/agent-security/chat/refresh', {})
    return response.data
  },
  async authorizeApproval(payload) {
    const response = await api.post('/agent-security/approval-authorizations', payload)
    return response.data
  },
}

export const transactionApi = {
  async getAll(params = {}, config = {}) {
    const response = await api.get('/transactions', { ...config, params })
    return response.data
  },
}

export const agentApi = {
  async getLatestConversation(config = {}) {
    const response = await api.get('/agent/conversations/latest', config)
    return response.data
  },
  async getConversation(conversationId, config = {}) {
    const response = await api.get(`/agent/conversations/${conversationId}`, config)
    return response.data
  },
  async sendMessage(payload) {
    const response = await api.post('/agent/chat', payload, { timeout: 90000 })
    return response.data
  },
}

export const recipientApi = {
  async search(search, config = {}) {
    const response = await api.get('/recipients/search', {
      ...config,
      params: { ...config.params, search },
    })
    return response.data
  },
}

export const transferApi = {
  async prepare(payload) {
    const response = await api.post('/transfers/prepare', payload)
    return response.data
  },
  async approve(transferId, authorizationToken) {
    const response = await api.post(`/transfers/${transferId}/approve`, { authorizationToken })
    return response.data
  },
}

export const swapApi = {
  async prepare(payload) {
    const response = await api.post('/swaps/prepare', payload)
    return response.data
  },
  async getAllowance(swapId) {
    const response = await api.get(`/swaps/${swapId}/allowance`)
    return response.data
  },
  async prepareApproval(swapId) {
    const response = await api.post(`/swaps/${swapId}/approval/prepare`)
    return response.data
  },
  async executeApproval(swapId, stage, authorizationToken) {
    const response = await api.post(`/swaps/${swapId}/approval/execute`, {
      stage,
      confirmed: true,
      authorizationToken,
    })
    return response.data
  },
  async execute(swapId, authorizationToken) {
    const response = await api.post(`/swaps/${swapId}/execute`, {
      confirmed: true,
      authorizationToken,
    })
    return response.data
  },
  async getStatus(swapId) {
    const response = await api.get(`/swaps/${swapId}`)
    return response.data
  },
  async getAll(config = {}) {
    const response = await api.get('/swaps', config)
    return response.data
  },
}

export const textileFxApi = {
  async preview(payload) {
    const response = await api.post('/textile-fx/preview', payload, { timeout: 75000 })
    return response.data
  },
  async requestQuote(payload) {
    const response = await api.post('/textile-fx/quotes', payload, { timeout: 80000 })
    return response.data
  },
  async getHistory(params = {}) {
    const response = await api.get('/textile-fx/quotes', { params })
    return response.data
  },
  async getStatus(quoteId) {
    const response = await api.get(`/textile-fx/quotes/${quoteId}`)
    return response.data
  },
  async getAllowance(quoteId) {
    const response = await api.get(`/textile-fx/quotes/${quoteId}/allowance`)
    return response.data
  },
  async prepareApproval(quoteId) {
    const response = await api.post(`/textile-fx/quotes/${quoteId}/approval/prepare`, {})
    return response.data
  },
  async executeApproval(quoteId, stage, authorizationToken) {
    const response = await api.post(
      `/textile-fx/quotes/${quoteId}/approval/execute`,
      { stage, confirmed: true, authorizationToken },
      { timeout: 45000 },
    )
    return response.data
  },
  async executeSwap(quoteId, authorizationToken) {
    const response = await api.post(
      `/textile-fx/quotes/${quoteId}/execute`,
      { confirmed: true, authorizationToken },
      { timeout: 45000 },
    )
    return response.data
  },
}

export const portfolioApi = {
  async getSummary(config = {}) {
    const response = await api.get('/portfolio/summary', config)
    return response.data
  },
}

export function getApiErrorMessage(error) {
  const body = error?.response?.data
  const details = body?.error?.details

  if (Array.isArray(details) && details.length > 0) {
    return details.map((detail) => detail.message).filter(Boolean).join(' ')
  }

  if (body?.error?.message) {
    return body.error.message
  }

  if (error?.code === 'ECONNABORTED') {
    return 'The request took too long. Please try again.'
  }

  if (error?.response) {
    return body?.message || 'The request could not be completed. Please try again.'
  }

  return 'Unable to reach ZeekPay. Check your connection and API URL.'
}
