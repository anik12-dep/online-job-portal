import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import {
  fetchCurrentUser,
  loginUser,
  logoutUser,
  registerUser,
} from '../api/auth.api.js'
import { setUnauthorizedHandler } from '../api/client.js'
import { AuthContext } from './AuthContext.js'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const userRef = useRef(null)

  useEffect(() => {
    userRef.current = user
  }, [user])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (userRef.current) {
        setUser(null)
        toast.error('Your session has expired. Please log in again.')
      }
    })

    return () => setUnauthorizedHandler(null)
  }, [])

  const restoreSession = useCallback(async () => {
    try {
      const response = await fetchCurrentUser()
      setUser(response?.data?.user ?? null)
    } catch {
      setUser(null)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true

    fetchCurrentUser()
      .then((response) => {
        if (active) {
          setUser(response?.data?.user ?? null)
        }
      })
      .catch(() => {
        if (active) {
          setUser(null)
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false)
        }
      })

    return () => {
      active = false
    }
  }, [])

  const login = useCallback(async (credentials) => {
    const response = await loginUser(credentials)
    const loggedInUser = response?.data?.user ?? null
    setUser(loggedInUser)
    return loggedInUser
  }, [])

  const register = useCallback(async (payload) => {
    const response = await registerUser(payload)
    const registeredUser = response?.data?.user ?? null
    setUser(registeredUser)
    return registeredUser
  }, [])

  const logout = useCallback(async () => {
    setIsLoggingOut(true)
    userRef.current = null
    setUser(null)
    try {
      await logoutUser()
    } finally {
      setIsLoggingOut(false)
    }
  }, [])

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      isLoading,
      isLoggingOut,
      login,
      register,
      logout,
      refreshUser: restoreSession,
    }),
    [user, isLoading, isLoggingOut, login, register, logout, restoreSession]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
