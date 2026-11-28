import { useCallback, useEffect, useRef, useState } from 'react'
import AuthContext from './auth-context.js'
import {
  AUTH_TOKEN_KEY,
  AUTH_USER_KEY,
  authApi,
  getApiErrorMessage,
  walletApi,
} from '../services/api.js'

function readStoredUser() {
  const token = sessionStorage.getItem(AUTH_TOKEN_KEY)
  const storedUser = sessionStorage.getItem(AUTH_USER_KEY)

  if (!token || !storedUser) {
    sessionStorage.removeItem(AUTH_TOKEN_KEY)
    sessionStorage.removeItem(AUTH_USER_KEY)
    return null
  }

  try {
    const user = JSON.parse(storedUser)
    if (
      !user ||
      typeof user !== 'object' ||
      typeof user.id !== 'string' ||
      typeof user.email !== 'string'
    ) {
      throw new Error('Stored user profile is invalid.')
    }
    return user
  } catch {
    sessionStorage.removeItem(AUTH_TOKEN_KEY)
    sessionStorage.removeItem(AUTH_USER_KEY)
    return null
  }
}

function storeSession(response) {
  const result = response?.data
  if (
    !result ||
    typeof result.token !== 'string' ||
    !result.token ||
    !result.user ||
    typeof result.user.id !== 'string' ||
    typeof result.user.email !== 'string'
  ) {
    throw new Error('The server returned an unexpected authentication response.')
  }

  sessionStorage.setItem(AUTH_TOKEN_KEY, result.token)
  sessionStorage.setItem(AUTH_USER_KEY, JSON.stringify(result.user))
  return result.user
}

function getPublicWallet(wallet) {
  if (
    !wallet ||
    typeof wallet.address !== 'string' ||
    typeof wallet.network !== 'string'
  ) {
    throw new Error('The server returned incomplete public wallet information.')
  }

  return {
    address: wallet.address,
    network: wallet.network,
  }
}

function getWalletStatus(response) {
  const result = response?.data
  if (!result || typeof result.hasWallet !== 'boolean') {
    throw new Error('The server returned an unexpected wallet status response.')
  }

  if (!result.hasWallet) {
    if (result.wallet !== null) {
      throw new Error('The server returned an inconsistent wallet status response.')
    }
    return null
  }

  return getPublicWallet(result.wallet)
}

function getWalletErrorMessage(error) {
  if (error?.response || error?.code === 'ECONNABORTED') {
    return getApiErrorMessage(error)
  }
  return error?.message || 'Unable to check your wallet. Please try again.'
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser)
  const [walletState, setWalletState] = useState({
    status: sessionStorage.getItem(AUTH_TOKEN_KEY) ? 'loading' : 'idle',
    wallet: null,
    error: '',
  })
  const [walletCheckVersion, setWalletCheckVersion] = useState(0)
  const [walletCreated, setWalletCreated] = useState(false)
  const isCreatingWallet = useRef(false)

  useEffect(() => {
    function handleUnauthorized() {
      setUser(null)
      setWalletState({ status: 'idle', wallet: null, error: '' })
      setWalletCreated(false)
    }

    window.addEventListener('zeekpay:unauthorized', handleUnauthorized)
    return () => window.removeEventListener('zeekpay:unauthorized', handleUnauthorized)
  }, [])

  useEffect(() => {
    if (!user) {
      return undefined
    }

    const controller = new AbortController()

    walletApi
      .getMine({ signal: controller.signal })
      .then((response) => {
        const wallet = getWalletStatus(response)
        if (!controller.signal.aborted) {
          setWalletState({
            status: wallet ? 'has-wallet' : 'no-wallet',
            wallet,
            error: '',
          })
          setWalletCreated(false)
        }
      })
      .catch((error) => {
        if (controller.signal.aborted) {
          return
        }

        if (error?.response?.status === 401) {
          sessionStorage.removeItem(AUTH_TOKEN_KEY)
          sessionStorage.removeItem(AUTH_USER_KEY)
          setUser(null)
          setWalletState({ status: 'idle', wallet: null, error: '' })
          setWalletCreated(false)
          return
        }

        setWalletState({
          status: 'error',
          wallet: null,
          error: getWalletErrorMessage(error),
        })
      })

    return () => controller.abort()
  }, [user, walletCheckVersion])

  const register = useCallback(async (payload) => {
    const response = await authApi.register(payload)
    setWalletState({ status: 'loading', wallet: null, error: '' })
    setWalletCreated(false)
    setUser(storeSession(response))
  }, [])

  const login = useCallback(async (credentials) => {
    const response = await authApi.login(credentials)
    setWalletState({ status: 'loading', wallet: null, error: '' })
    setWalletCreated(false)
    setUser(storeSession(response))
  }, [])

  const updateUser = useCallback((profile) => {
    if (
      !profile ||
      typeof profile.id !== 'string' ||
      profile.id !== user?.id ||
      typeof profile.email !== 'string'
    ) {
      throw new Error('The server returned an invalid user profile.')
    }

    const updatedUser = { ...user, ...profile }
    sessionStorage.setItem(AUTH_USER_KEY, JSON.stringify(updatedUser))
    setUser(updatedUser)
    return updatedUser
  }, [user])

  const signOut = useCallback(() => {
    sessionStorage.removeItem(AUTH_TOKEN_KEY)
    sessionStorage.removeItem(AUTH_USER_KEY)
    setUser(null)
    setWalletState({ status: 'idle', wallet: null, error: '' })
    setWalletCreated(false)
  }, [])

  const refreshWallet = useCallback(() => {
    setWalletState({ status: 'loading', wallet: null, error: '' })
    setWalletCheckVersion((version) => version + 1)
  }, [])

  const createWallet = useCallback(async () => {
    if (isCreatingWallet.current) {
      throw new Error('Wallet creation is already in progress.')
    }

    isCreatingWallet.current = true
    try {
      const response = await walletApi.create()
      const wallet = getPublicWallet(response?.data?.wallet)
      setWalletState({ status: 'has-wallet', wallet, error: '' })
      setWalletCreated(true)
      return wallet
    } catch (error) {
      if (error?.response?.status === 401) {
        signOut()
      }
      throw error
    } finally {
      isCreatingWallet.current = false
    }
  }, [signOut])

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user),
        register,
        login,
        updateUser,
        signOut,
        wallet: walletState.wallet,
        walletStatus: walletState.status,
        walletError: walletState.error,
        walletCreated,
        refreshWallet,
        createWallet,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}
