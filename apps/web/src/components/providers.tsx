"use client";

import * as React from "react";
import { Toaster } from "sonner";
import { dictionary, type Locale } from "@/lib/i18n";

export type ThemeMode = "light" | "dark" | "system";

export interface MerchantSummary {
  id: string;
  name: string;
  businessType: string;
  city: string;
  status: string;
}

interface AppContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (typeof dictionary)[Locale];
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  resolvedTheme: "light" | "dark";
  merchants: MerchantSummary[];
  merchantId: string;
  setMerchantId: (id: string) => void;
  activeMerchant: MerchantSummary | null;
}

const AppContext = React.createContext<AppContextValue | null>(null);

export function Providers({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>("en");
  const [theme, setThemeState] = React.useState<ThemeMode>("system");
  const [resolvedTheme, setResolvedTheme] = React.useState<"light" | "dark">(
    "light",
  );
  const [merchants, setMerchants] = React.useState<MerchantSummary[]>([]);
  const [merchantId, setMerchantIdState] = React.useState("mrc_sanaa_trade");

  React.useEffect(() => {
    try {
      const savedLocale = window.localStorage.getItem("yp_locale");
      if (savedLocale === "ar" || savedLocale === "en") {
        setLocaleState(savedLocale);
      }
      const savedTheme = window.localStorage.getItem("yp_theme");
      if (
        savedTheme === "light" ||
        savedTheme === "dark" ||
        savedTheme === "system"
      ) {
        setThemeState(savedTheme);
      }
      const savedMerchant = window.localStorage.getItem("yp_merchant_id");
      if (savedMerchant) {
        setMerchantIdState(savedMerchant);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  React.useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    try {
      window.localStorage.setItem("yp_locale", locale);
    } catch {
      // Ignore storage access errors
    }
  }, [locale]);

  React.useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const effective: "light" | "dark" =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
      setResolvedTheme(effective);
      document.documentElement.classList.toggle("dark", effective === "dark");
    };
    apply();
    try {
      window.localStorage.setItem("yp_theme", theme);
    } catch {
      // Ignore storage access errors
    }
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  React.useEffect(() => {
    fetch("/api/v1/dev/merchants", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { merchants: [] }))
      .then((data) => {
        const list = (data.merchants ?? []) as MerchantSummary[];
        setMerchants(list);
        if (list.length > 0 && !list.some((m) => m.id === merchantId)) {
          setMerchantIdState(list[0].id);
        }
      })
      .catch(() => undefined);
  }, [merchantId]);

  const setMerchantId = React.useCallback((id: string) => {
    setMerchantIdState(id);
    try {
      window.localStorage.setItem("yp_merchant_id", id);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const activeMerchant = React.useMemo(
    () => merchants.find((m) => m.id === merchantId) ?? null,
    [merchants, merchantId],
  );

  const value = React.useMemo<AppContextValue>(
    () => ({
      locale,
      setLocale: setLocaleState,
      t: dictionary[locale],
      theme,
      setTheme: setThemeState,
      resolvedTheme,
      merchants,
      merchantId,
      setMerchantId,
      activeMerchant,
    }),
    [
      locale,
      theme,
      resolvedTheme,
      merchants,
      merchantId,
      setMerchantId,
      activeMerchant,
    ],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <Toaster
        position={locale === "ar" ? "top-left" : "top-right"}
        theme={resolvedTheme}
        richColors
      />
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = React.useContext(AppContext);
  if (!ctx) {
    throw new Error("useApp must be used within Providers");
  }
  return ctx;
}
