import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authService } from '../services/authService';
import { setUnauthorizedHandler } from '../services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionMessage, setSessionMessage] = useState('');

  const clearAuth = useCallback((message = '') => {
    setUser(null);
    if (message) {
      setSessionMessage(message);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((msg) => {
      clearAuth(msg || 'Your session has expired. Please log in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [clearAuth]);

  const refreshSession = useCallback(async () => {
    try {
      const res = await authService.getMe();
      setUser(res.data?.user || null);
      setSessionMessage('');
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  const adminLogin = useCallback(async (credentials) => {
    const res = await authService.adminLogin(credentials);
    setUser(res.data.user);
    setSessionMessage('');
    return res.data.user;
  }, []);

  const posLogin = useCallback(async (credentials) => {
    const res = await authService.posLogin(credentials);
    setUser(res.data.user);
    setSessionMessage('');
    return res.data.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      setUser(null);
      setSessionMessage('');
    }
  }, []);

  const hasPermission = useCallback(
    (permission) => {
      if (!user || !Array.isArray(user.permissions)) return false;
      return user.permissions.includes(permission);
    },
    [user]
  );

  const hasRole = useCallback(
    (...roles) => {
      if (!user) return false;
      return roles.includes(user.role);
    },
    [user]
  );

  const value = useMemo(
    () => ({
      user,
      loading,
      sessionMessage,
      clearSessionMessage: () => setSessionMessage(''),
      isAuthenticated: Boolean(user),
      adminLogin,
      posLogin,
      logout,
      refreshSession,
      hasPermission,
      hasRole,
    }),
    [user, loading, sessionMessage, adminLogin, posLogin, logout, refreshSession, hasPermission, hasRole]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
