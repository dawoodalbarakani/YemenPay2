"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import {
  ArrowLeftRight,
  BookOpen,
  Landmark,
  Languages,
  LayoutDashboard,
  Link2,
  Moon,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Wallet,
  Webhook,
} from "lucide-react";
import { useApp } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const {
    locale,
    setLocale,
    t,
    resolvedTheme,
    setTheme,
    merchants,
    merchantId,
    setMerchantId,
  } = useApp();

  if (pathname.startsWith("/pay/")) {
    return (
      <div className="min-h-dvh bg-background text-foreground">{children}</div>
    );
  }

  const navItems = [
    { href: "/", label: t.nav.overview, icon: LayoutDashboard },
    { href: "/payments", label: t.nav.payments, icon: ArrowLeftRight },
    { href: "/links", label: t.nav.links, icon: Link2 },
    { href: "/refunds", label: t.nav.refunds, icon: RotateCcw },
    { href: "/disputes", label: t.nav.disputes, icon: ShieldAlert },
    { href: "/settlements", label: t.nav.settlements, icon: Landmark },
    { href: "/webhooks", label: t.nav.webhooks, icon: Webhook },
    { href: "/ledger", label: t.nav.ledger, icon: BookOpen },
    { href: "/settings", label: t.nav.settings, icon: Settings },
  ];
  const mobileNavItems = [
    navItems[0],
    navItems[1],
    navItems[2],
    navItems[7],
    navItems[8],
  ];

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <div className="min-h-dvh flex bg-background text-foreground">
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:shrink-0 border-e border-border bg-sidebar">
        <div className="flex h-16 items-center gap-3 px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-primary text-primary-foreground shadow-[var(--fluent-shadow-2)]">
            <Wallet className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="font-display text-sm font-semibold tracking-tight truncate">
              {t.brand}
            </p>
            <p className="text-xs text-muted-foreground truncate">
              {t.portalTitle}
            </p>
          </div>
        </div>
        <Separator />
        {merchants.length > 0 ? (
          <div className="p-3">
            <select
              aria-label={t.settings.merchantLabel}
              value={merchantId}
              onChange={(e) => setMerchantId(e.target.value)}
              className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-xs font-medium text-foreground shadow-[var(--fluent-shadow-2)] focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
            >
              {merchants.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <nav className="flex-1 space-y-1 p-3 pt-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative flex items-center gap-3 rounded-[4px] px-3 py-2 text-sm font-medium transition-colors min-h-[40px]",
                  active
                    ? "bg-card text-foreground font-semibold shadow-[var(--fluent-shadow-2)]"
                    : "text-muted-foreground hover:bg-card/60 hover:text-foreground",
                )}
              >
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute start-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-primary"
                  />
                ) : null}
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    active ? "text-primary" : "",
                  )}
                />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <Separator />
        <div className="space-y-2 p-3">
          <a
            href="/admin"
            className="flex items-center gap-2.5 rounded-[4px] px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-card/60 hover:text-foreground transition-colors min-h-[40px]"
          >
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>{t.nav.adminConsole}</span>
          </a>
          <div className="flex items-center gap-2 px-1">
            <Button
              variant="outline"
              size="sm"
              className="flex-1 gap-1.5"
              onClick={() => setLocale(locale === "en" ? "ar" : "en")}
            >
              <Languages className="h-3.5 w-3.5" />
              <span>{t.actions.switchLang}</span>
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label={
                resolvedTheme === "dark"
                  ? t.actions.lightMode
                  : t.actions.darkMode
              }
              onClick={() =>
                setTheme(resolvedTheme === "dark" ? "light" : "dark")
              }
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </Button>
          </div>
        </div>
      </aside>

      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border fluent-acrylic px-4 lg:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-primary text-primary-foreground shadow-[var(--fluent-shadow-2)]">
              <Wallet className="h-4 w-4" />
            </div>
            <span className="font-display text-sm font-semibold truncate">
              {t.brand}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="px-2"
              onClick={() => setLocale(locale === "en" ? "ar" : "en")}
            >
              {t.actions.switchLang}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9 min-w-[36px]"
              aria-label={
                resolvedTheme === "dark"
                  ? t.actions.lightMode
                  : t.actions.darkMode
              }
              onClick={() =>
                setTheme(resolvedTheme === "dark" ? "light" : "dark")
              }
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </Button>
            <a
              href="/admin"
              aria-label={t.nav.adminConsole}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <ShieldCheck className="h-4 w-4" />
            </a>
          </div>
        </header>

        <div className="border-b border-border fluent-acrylic px-4 py-2 text-xs text-muted-foreground sm:px-6 lg:px-8">
          {t.sandboxNotice}
        </div>

        <motion.main
          key={pathname}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-8 max-w-7xl w-full mx-auto space-y-6"
        >
          {children}
        </motion.main>

        <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border fluent-acrylic lg:hidden">
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative flex flex-col items-center justify-center gap-1 py-2 text-[11px] font-medium min-h-[56px] transition-colors",
                  active
                    ? "text-primary font-semibold"
                    : "text-muted-foreground",
                )}
              >
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 start-1/2 h-[2px] w-6 -translate-x-1/2 rounded-full bg-primary rtl:translate-x-1/2"
                  />
                ) : null}
                <Icon className="h-4 w-4" />
                <span className="truncate max-w-full px-1">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
