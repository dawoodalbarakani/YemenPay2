"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Toaster } from "sonner";
import { adminDictionary, type Locale } from "@/lib/i18n";

export type Theme = "light" | "dark";

export interface AuthStatus {
  needsSetup: boolean;
  usesEnvPasscode: boolean;
  adminEmail: string | null;
}

export interface AdminSession {
  actor: string;
  role: string;
  expiresAt: string;
}

interface AdminContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  t: (typeof adminDictionary)[Locale];
  theme: Theme;
  setTheme: (next: Theme) => void;
  toggleTheme: () => void;
  authStatus: AuthStatus | null;
  authLoading: boolean;
  session: AdminSession | null;
  token: string | null;
  setupAdmin: (email: string, password: string) => Promise<void>;
  loginAdmin: (password: string) => Promise<void>;
  logoutAdmin: () => Promise<void>;
  apiFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
}

const AdminContext = createContext<AdminContextValue | null>(null);

export function AdminProviders({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>("en");
  const [theme, setThemeState] = useState<Theme>("light");
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  // Bearer token lives strictly in React memory — never in localStorage or sessionStorage.
  const [token, setToken] = useState<string | null>(null);
  const [session, setSession] = useState<AdminSession | null>(null);

  useEffect(() => {
    try {
      const savedLocale = window.localStorage.getItem("yp_locale");
      if (savedLocale === "ar" || savedLocale === "en") {
        setLocaleState(savedLocale);
      }
      const savedTheme = window.localStorage.getItem("yp_theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        setThemeState(savedTheme);
      } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
        setThemeState("dark");
      }
    } catch {
      // ignore storage restrictions
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    try {
      window.localStorage.setItem("yp_locale", locale);
    } catch {
      // ignore
    }
  }, [locale]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      window.localStorage.setItem("yp_theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const res = await fetch("/api/v1/dev/auth/status", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as AuthStatus;
        setAuthStatus(data);
      }
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  const setLocale = useCallback((next: Locale) => setLocaleState(next), []);
  const toggleLocale = useCallback(
    () => setLocaleState((prev) => (prev === "en" ? "ar" : "en")),
    [],
  );
  const setTheme = useCallback((next: Theme) => setThemeState(next), []);
  const toggleTheme = useCallback(
    () => setThemeState((prev) => (prev === "light" ? "dark" : "light")),
    [],
  );

  const setupAdmin = useCallback(async (email: string, password: string) => {
    const res = await fetch("/api/v1/dev/auth/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      token?: string;
      actor?: string;
      role?: string;
      expiresAt?: string;
      message?: string | string[];
    };
    if (!res.ok || !payload.token || !payload.actor) {
      const msg = Array.isArray(payload.message)
        ? payload.message.join(", ")
        : payload.message || "Failed to initialize admin account";
      throw new Error(msg);
    }
    setToken(payload.token);
    setSession({
      actor: payload.actor,
      role: payload.role || "super_admin",
      expiresAt: payload.expiresAt || "",
    });
    setAuthStatus({
      needsSetup: false,
      usesEnvPasscode: false,
      adminEmail: payload.actor,
    });
  }, []);

  const loginAdmin = useCallback(async (password: string) => {
    const res = await fetch("/api/v1/dev/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      token?: string;
      actor?: string;
      role?: string;
      expiresAt?: string;
      message?: string | string[];
    };
    if (!res.ok || !payload.token || !payload.actor) {
      const msg = Array.isArray(payload.message)
        ? payload.message.join(", ")
        : payload.message || "Invalid credentials";
      throw new Error(msg);
    }
    setToken(payload.token);
    setSession({
      actor: payload.actor,
      role: payload.role || "super_admin",
      expiresAt: payload.expiresAt || "",
    });
  }, []);

  const logoutAdmin = useCallback(async () => {
    if (token) {
      try {
        await fetch("/api/v1/dev/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // best effort revoke
      }
    }
    setToken(null);
    setSession(null);
    await refreshAuthStatus();
  }, [token, refreshAuthStatus]);

  const apiFetch = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const headers = new Headers(init?.headers);
      if (token) {
        headers.set("Authorization", `Bearer ${token}`);
      }
      if (init?.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      const res = await fetch(path, {
        ...init,
        headers,
        cache: "no-store",
      });
      if (res.status === 401) {
        setToken(null);
        setSession(null);
        throw new Error("Session expired. Please sign in again.");
      }
      const data = (await res.json().catch(() => ({}))) as T & {
        message?: string | string[];
      };
      if (!res.ok) {
        const msg = Array.isArray(data?.message)
          ? data.message.join(", ")
          : data?.message || `HTTP ${res.status}`;
        throw new Error(msg);
      }
      return data;
    },
    [token],
  );

  const value = useMemo<AdminContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t: adminDictionary[locale],
      theme,
      setTheme,
      toggleTheme,
      authStatus,
      authLoading,
      session,
      token,
      setupAdmin,
      loginAdmin,
      logoutAdmin,
      apiFetch,
    }),
    [
      locale,
      setLocale,
      toggleLocale,
      theme,
      setTheme,
      toggleTheme,
      authStatus,
      authLoading,
      session,
      token,
      setupAdmin,
      loginAdmin,
      logoutAdmin,
      apiFetch,
    ],
  );

  return (
    <AdminContext.Provider value={value}>
      {children}
      <Toaster
        position={locale === "ar" ? "top-left" : "top-right"}
        theme={theme}
        richColors
      />
    </AdminContext.Provider>
  );
}

export function useAdmin() {
  const ctx = useContext(AdminContext);
  if (!ctx) {
    throw new Error("useAdmin must be used inside AdminProviders");
  }
  return ctx;
}
