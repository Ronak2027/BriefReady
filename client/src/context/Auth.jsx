import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    api.me().then((d) => setUser(d.user)).catch(() => setUser(null)).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const on = () => setExpired((e) => e || !!user);
    window.addEventListener('session-expired', on);
    return () => window.removeEventListener('session-expired', on);
  }, [user]);

  const login = useCallback(async (b) => { const d = await api.login(b); setUser(d.user); setExpired(false); return d.user; }, []);
  const register = useCallback(async (b) => { const d = await api.register(b); setUser(d.user); return d.user; }, []);
  const logout = useCallback(async () => { try { await api.logout(); } finally { setUser(null); setExpired(false); } }, []);

  const value = useMemo(() => ({ user, setUser, loading, login, register, logout, expired, setExpired }), [user, loading, login, register, logout, expired]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
