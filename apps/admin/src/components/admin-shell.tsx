"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  ArrowUpRight,
  Building2,
  FileCheck2,
  Landmark,
  Languages,
  LayoutDashboard,
  Lock,
  LogOut,
  Moon,
  RotateCcw,
  Scale,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Webhook,
} from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

function AuthGate() {
  const {
    t,
    locale,
    theme,
    toggleLocale,
    toggleTheme,
    authStatus,
    setupAdmin,
    loginAdmin,
  } = useAdmin();
  const [email, setEmail] = useState("ops@yemenpay.local");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const needsSetup = Boolean(authStatus?.needsSetup);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (needsSetup) {
        await setupAdmin(email, password);
      } else {
        await loginAdmin(password);
      }
      setPassword("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border fluent-acrylic px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-primary text-primary-foreground shadow-[var(--fluent-shadow-2)]">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <span className="font-display text-sm font-semibold">
              {t.brand}
            </span>
            <span className="mx-1.5 text-muted-foreground">·</span>
            <span className="text-xs text-muted-foreground">
              {t.consoleLabel}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleLocale}
            aria-label="Switch language"
          >
            <Languages className="h-4 w-4" />
            <span>{t.common.switchLang}</span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label={t.common.toggleTheme}
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </Button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="w-full max-w-md"
        >
          <Card className="shadow-[var(--fluent-shadow-4)]">
            <CardHeader>
              <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-[6px] bg-accent text-accent-foreground">
                <Lock className="h-5 w-5" />
              </div>
              <CardTitle>
                {needsSetup ? t.auth.setupTitle : t.auth.loginTitle}
              </CardTitle>
              <CardDescription>
                {needsSetup ? t.auth.setupSubtitle : t.auth.loginSubtitle}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {authStatus?.usesEnvPasscode ? (
                <p className="text-xs text-muted-foreground">
                  {t.auth.envPasscodeNotice}
                </p>
              ) : null}

              <form onSubmit={handleSubmit} className="space-y-4">
                {needsSetup ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="admin-email">{t.auth.emailLabel}</Label>
                    <Input
                      id="admin-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.auth.emailPlaceholder}
                    />
                  </div>
                ) : authStatus?.adminEmail ? (
                  <div className="text-xs text-muted-foreground">
                    <span>{t.auth.emailLabel}: </span>
                    <span className="font-mono text-foreground">
                      {authStatus.adminEmail}
                    </span>
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor="admin-password">{t.auth.passwordLabel}</Label>
                  <Input
                    id="admin-password"
                    type="password"
                    required
                    minLength={needsSetup ? 8 : 1}
                    autoComplete={
                      needsSetup ? "new-password" : "current-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.auth.passwordPlaceholder}
                  />
                </div>

                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting
                    ? t.auth.submitting
                    : needsSetup
                      ? t.auth.setupAction
                      : t.auth.loginAction}
                </Button>
              </form>

              <Separator />

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{t.auth.sessionNote}</span>
                <a
                  href="/"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  <span>{t.merchantPortal}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {locale === "ar" ? t.sandboxNotice : t.sandboxNotice}
              </p>
            </CardContent>
          </Card>
        </motion.div>
      </main>
    </div>
  );
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const {
    t,
    theme,
    toggleLocale,
    toggleTheme,
    authLoading,
    session,
    logoutAdmin,
  } = useAdmin();
  const pathname = usePathname();

  if (authLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
        {t.common.loading}
      </div>
    );
  }

  if (!session) {
    return <AuthGate />;
  }

  const navItems = [
    { href: "/", label: t.nav.overview, icon: LayoutDashboard },
    { href: "/merchants", label: t.nav.merchants, icon: Building2 },
    { href: "/providers", label: t.nav.providers, icon: Server },
    { href: "/operations", label: t.nav.operations, icon: Activity },
    { href: "/refunds", label: t.nav.refunds, icon: RotateCcw },
    { href: "/disputes", label: t.nav.disputes, icon: ShieldAlert },
    { href: "/settlements", label: t.nav.settlements, icon: Landmark },
    {
      href: "/reconciliation",
      label: t.nav.reconciliation,
      icon: FileCheck2,
    },
    { href: "/outbox", label: t.nav.outbox, icon: Webhook },
    { href: "/audit", label: t.nav.audit, icon: Scale },
  ];

  return (
    <div className="min-h-dvh bg-background text-foreground lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:border-e lg:border-border lg:bg-sidebar">
        <div className="flex items-center gap-2.5 px-5 py-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-primary text-primary-foreground shadow-[var(--fluent-shadow-2)]">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0 leading-tight">
            <p className="font-display truncate text-sm font-semibold">
              {t.brand}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {t.consoleLabel}
            </p>
          </div>
        </div>

        <Separator />

        <nav className="flex-1 space-y-1 overflow-y-auto p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "relative flex min-h-[40px] items-center gap-3 rounded-[4px] px-3 py-2 text-sm font-medium transition-colors",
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
            href="/"
            className="flex min-h-[40px] items-center justify-between rounded-[4px] px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-card/60 hover:text-foreground"
          >
            <span>{t.merchantPortal}</span>
            <ArrowUpRight className="h-4 w-4" />
          </a>

          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="flex-1"
              onClick={toggleLocale}
            >
              <Languages className="h-4 w-4" />
              <span>{t.common.switchLang}</span>
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={toggleTheme}
              aria-label={t.common.toggleTheme}
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </Button>
          </div>

          <div className="flex items-center justify-between gap-2 px-1 pt-1">
            <span className="truncate font-mono text-xs text-muted-foreground">
              {session.actor}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-[36px] px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => void logoutAdmin()}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{t.signOut}</span>
            </Button>
          </div>
        </div>
      </aside>

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Header & Scrollable Nav Strip */}
        <header className="sticky top-0 z-30 border-b border-border fluent-acrylic lg:hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-primary text-primary-foreground shadow-[var(--fluent-shadow-2)]">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div className="min-w-0 leading-tight">
                <p className="font-display truncate text-sm font-semibold">
                  {t.brand} · {t.consoleLabel}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="min-h-[40px] px-2.5 text-xs"
                onClick={toggleLocale}
              >
                {t.common.switchLang}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleTheme}
                aria-label={t.common.toggleTheme}
              >
                {theme === "dark" ? (
                  <Sun className="h-4 w-4" />
                ) : (
                  <Moon className="h-4 w-4" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void logoutAdmin()}
                aria-label={t.signOut}
              >
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <nav className="flex gap-1 overflow-x-auto border-t border-border px-3 py-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "relative inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-[4px] px-3 py-2 text-xs font-medium transition-colors",
                    active
                      ? "bg-card text-foreground font-semibold shadow-[var(--fluent-shadow-2)]"
                      : "text-muted-foreground hover:bg-secondary",
                  )}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 start-1/2 h-[2px] w-6 -translate-x-1/2 rounded-full bg-primary rtl:translate-x-1/2"
                    />
                  ) : null}
                  <Icon
                    className={cn("h-3.5 w-3.5", active ? "text-primary" : "")}
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
            <a
              href="/"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-[4px] px-3 py-2 text-xs text-muted-foreground hover:bg-secondary"
            >
              <span>{t.merchantPortal}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </nav>
        </header>

        {/* Sub-header Notice */}
        <div className="border-b border-border fluent-acrylic px-4 py-2 text-xs text-muted-foreground sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t.sandboxNotice}</span>
            <span className="font-mono">{session.actor}</span>
          </div>
        </div>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6 lg:p-8">
          <AnimatePresence mode="wait">
            <motion.div
              key={pathname}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
