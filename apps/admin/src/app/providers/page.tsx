"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import { ListGridToggle } from "@/components/view-toggle";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, humanizeCode, statusTextClass } from "@/lib/utils";
import { filterItemsByQuery, type ViewMode } from "@/lib/view-mode";

interface ProviderRow {
  id: string;
  code: string;
  displayName: string;
  adapterType: string;
  status: string;
  priority: number;
  supportsDirectApi: number;
  supportsRedirect: number;
  attemptCount: number;
  unknownCount: number;
}

interface CallbackEventRow {
  id: string;
  providerCode: string;
  externalEventId: string;
  paymentAttemptId: string | null;
  paymentIntentId: string | null;
  targetStatus: string;
  timestampHeader: number;
  signatureValid: number;
  deduped: number;
  outcome: string;
  rejectionReason: string | null;
  receivedAt: string;
}

interface TargetAttemptOption {
  id: string;
  paymentIntentId: string;
  providerCode: string;
  status: string;
  providerReference: string | null;
}

export default function ProvidersPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [callbacks, setCallbacks] = useState<CallbackEventRow[]>([]);
  const [targetAttempts, setTargetAttempts] = useState<TargetAttemptOption[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("list");

  const filteredProviders = useMemo(() => {
    return filterItemsByQuery(providers, search, (p) => [
      p.code,
      p.displayName,
      p.adapterType,
      p.status,
    ]);
  }, [providers, search]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [priorityTarget, setPriorityTarget] = useState<ProviderRow | null>(
    null,
  );
  const [priorityVal, setPriorityVal] = useState("10");

  const [simOpen, setSimOpen] = useState(false);
  const [simAttemptId, setSimAttemptId] = useState("");
  const [simMode, setSimMode] = useState("valid_signed");
  const [simStatus, setSimStatus] = useState<"succeeded" | "failed">(
    "succeeded",
  );
  const [simRunning, setSimRunning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [provRes, cbRes] = await Promise.all([
        apiFetch<{ providers: ProviderRow[] }>("/api/v1/dev/admin/providers"),
        apiFetch<{
          events: CallbackEventRow[];
          targetAttempts: TargetAttemptOption[];
        }>("/api/v1/dev/admin/provider-callbacks"),
      ]);
      setProviders(provRes.providers);
      setCallbacks(cbRes.events);
      setTargetAttempts(cbRes.targetAttempts);
      if (cbRes.targetAttempts.length > 0 && !simAttemptId) {
        const preferred =
          cbRes.targetAttempts.find(
            (a) => a.status === "unknown" || a.status === "pending",
          ) ?? cbRes.targetAttempts[0];
        if (preferred) setSimAttemptId(preferred.id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error, simAttemptId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runCallbackSimulation(e: React.FormEvent) {
    e.preventDefault();
    if (!simAttemptId) return;
    setSimRunning(true);
    try {
      const res = await apiFetch<{
        accepted: boolean;
        deduped: boolean;
        outcome: string;
        rejectionReason: string | null;
      }>("/api/v1/dev/admin/provider-callbacks/simulate", {
        method: "POST",
        body: JSON.stringify({
          paymentAttemptId: simAttemptId,
          mode: simMode,
          targetStatus: simStatus,
        }),
      });
      if (res.deduped) {
        toast.info(`Deduped replay: ${res.rejectionReason ?? "duplicate"}`);
      } else if (!res.accepted) {
        toast.warning(
          `Callback blocked: ${res.outcome} (${res.rejectionReason ?? "rejected"})`,
        );
      } else {
        toast.success(`Signed callback accepted (${res.outcome})`);
      }
      setSimOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setSimRunning(false);
    }
  }

  async function toggleStatus(provider: ProviderRow) {
    const next = provider.status === "active" ? "inactive" : "active";
    setBusyId(provider.id);
    try {
      await apiFetch(`/api/v1/dev/admin/providers/${provider.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          status: next,
          reason: t.providers.reasonDefault,
        }),
      });
      toast.success(`${provider.displayName} → ${next}`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setBusyId(null);
    }
  }

  async function savePriority(e: React.FormEvent) {
    e.preventDefault();
    if (!priorityTarget) return;
    setBusyId(priorityTarget.id);
    try {
      const parsed = Number.parseInt(priorityVal, 10);
      await apiFetch(
        `/api/v1/dev/admin/providers/${priorityTarget.id}/priority`,
        {
          method: "PATCH",
          body: JSON.stringify({ priority: parsed }),
        },
      );
      toast.success(`${priorityTarget.displayName} priority → ${parsed}`);
      setPriorityTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.providers.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.providers.subtitle}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>{t.common.refresh}</span>
        </Button>
      </div>

      <div className="flex items-start gap-3 rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] px-4 py-3 text-sm text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>{t.providers.banner}</p>
      </div>

      <Card>
        <CardHeader className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>{t.providers.title}</CardTitle>
            <ListGridToggle
              value={viewMode}
              onChange={setViewMode}
              listLabel={t.common.listView}
              gridLabel={t.common.gridView}
            />
          </div>

          <div className="relative max-w-md">
            <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={locale === "ar" ? "ابحث باسم المزود أو رمزه أو نوع المحول..." : "Search provider code, name, or adapter..."}
              className="ps-9"
            />
          </div>
        </CardHeader>

        <CardContent className={viewMode === "list" ? "p-0" : "p-4"}>
          {viewMode === "list" ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.providers.provider}</TableHead>
                  <TableHead>{t.providers.mode}</TableHead>
                  <TableHead>{t.providers.certification}</TableHead>
                  <TableHead className="text-end">
                    {t.providers.priority}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.providers.attempts}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.providers.unknown}
                  </TableHead>
                  <TableHead>{t.providers.status}</TableHead>
                  <TableHead className="text-end">{t.providers.action}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredProviders.length ? (
                  filteredProviders.map((p) => {
                    const modes: string[] = [];
                    if (p.supportsDirectApi) modes.push("direct_api");
                    if (p.supportsRedirect) modes.push("redirect");
                    return (
                      <TableRow key={p.id}>
                        <TableCell>
                          <p className="font-medium">{p.displayName}</p>
                          <p className="font-mono text-xs text-muted-foreground">
                            {p.code}
                          </p>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {modes.join(" · ") || "—"}
                        </TableCell>
                        <TableCell>
                          <span
                            className={`text-xs font-medium capitalize ${statusTextClass(p.adapterType)}`}
                          >
                            {humanizeCode(p.adapterType)}
                          </span>
                        </TableCell>
                        <TableCell className="text-end font-mono tabular-nums">
                          {p.priority}
                        </TableCell>
                        <TableCell className="text-end font-mono tabular-nums">
                          {p.attemptCount}
                        </TableCell>
                        <TableCell className="text-end font-mono tabular-nums text-[#986f0b] dark:text-[#f7b955]">
                          {p.unknownCount}
                        </TableCell>
                        <TableCell>
                          <span
                            className={`text-xs font-medium capitalize ${statusTextClass(p.status)}`}
                          >
                            {p.status}
                          </span>
                        </TableCell>
                        <TableCell className="text-end">
                          <div className="inline-flex items-center gap-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setPriorityTarget(p);
                                setPriorityVal(String(p.priority));
                              }}
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5" />
                              <span>
                                {locale === "ar" ? "الأولوية" : "Priority"}
                              </span>
                            </Button>
                            <Button
                              variant={
                                p.status === "active" ? "outline" : "default"
                              }
                              size="sm"
                              disabled={busyId === p.id}
                              onClick={() => void toggleStatus(p)}
                            >
                              {p.status === "active"
                                ? t.providers.disable
                                : t.providers.enable}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                      {loading ? t.common.loading : "No matching providers found"}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredProviders.length ? (
                filteredProviders.map((p) => {
                  const modes: string[] = [];
                  if (p.supportsDirectApi) modes.push("direct_api");
                  if (p.supportsRedirect) modes.push("redirect");
                  return (
                    <div
                      key={p.id}
                      className="flex flex-col justify-between rounded-[4px] border border-border bg-card p-4 shadow-sm hover:border-primary/50 transition-colors"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold text-foreground">
                              {p.displayName}
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {p.code}
                            </p>
                          </div>
                          <span
                            className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-semibold capitalize ${statusTextClass(
                              p.status,
                            )}`}
                          >
                            {p.status}
                          </span>
                        </div>

                        <div className="space-y-1.5 border-t border-border pt-2 text-xs">
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">{t.providers.certification}:</span>
                            <span className="font-medium text-foreground">{humanizeCode(p.adapterType)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">{t.providers.mode}:</span>
                            <span className="font-mono text-muted-foreground">{modes.join(" · ") || "—"}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">{t.providers.priority}:</span>
                            <span className="font-mono font-medium">{p.priority}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">{t.providers.attempts}:</span>
                            <span className="font-mono tabular-nums">{p.attemptCount}</span>
                          </div>
                          {p.unknownCount > 0 ? (
                            <div className="flex justify-between text-[#986f0b] dark:text-[#f7b955]">
                              <span>{t.providers.unknown}:</span>
                              <span className="font-mono font-bold tabular-nums">{p.unknownCount}</span>
                            </div>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between border-t border-border pt-2 text-xs">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs gap-1"
                          onClick={() => {
                            setPriorityTarget(p);
                            setPriorityVal(String(p.priority));
                          }}
                        >
                          <SlidersHorizontal className="h-3 w-3" />
                          <span>{locale === "ar" ? "الأولوية" : "Priority"}</span>
                        </Button>
                        <Button
                          variant={p.status === "active" ? "outline" : "default"}
                          size="sm"
                          className="h-7 text-xs"
                          disabled={busyId === p.id}
                          onClick={() => void toggleStatus(p)}
                        >
                          {p.status === "active" ? t.providers.disable : t.providers.enable}
                        </Button>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="col-span-full py-8 text-center text-sm text-muted-foreground">
                  {loading ? t.common.loading : "No matching providers found"}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span>{t.providers.callbackTitle}</span>
            </CardTitle>
            <CardDescription className="mt-1">
              {t.providers.callbackSubtitle}
            </CardDescription>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={targetAttempts.length === 0}
            onClick={() => setSimOpen(true)}
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{t.providers.testCallback}</span>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.providers.eventId}</TableHead>
                <TableHead>{t.providers.provider}</TableHead>
                <TableHead>{t.providers.attemptCol}</TableHead>
                <TableHead>{t.providers.sigCol}</TableHead>
                <TableHead>{t.providers.outcomeCol}</TableHead>
                <TableHead>{t.providers.receivedCol}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {callbacks.map((cb) => (
                <TableRow key={cb.id}>
                  <TableCell className="font-mono text-xs font-medium">
                    {cb.externalEventId}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {cb.providerCode}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {cb.paymentAttemptId ?? "—"} · {cb.targetStatus}
                  </TableCell>
                  <TableCell>
                    <span
                      className={`text-xs font-medium ${
                        cb.signatureValid
                          ? "text-[#107c10] dark:text-[#54b054]"
                          : "text-[#c50f1f] dark:text-[#f1707b]"
                      }`}
                    >
                      {cb.signatureValid
                        ? t.providers.validSig
                        : t.providers.invalidSig}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span
                      className={`text-xs font-medium ${
                        cb.outcome === "accepted"
                          ? "text-[#107c10] dark:text-[#54b054]"
                          : cb.outcome === "deduped"
                            ? "text-[#986f0b] dark:text-[#f7b955]"
                            : "text-[#c50f1f] dark:text-[#f1707b]"
                      }`}
                    >
                      {humanizeCode(cb.outcome)}
                      {cb.rejectionReason
                        ? ` (${humanizeCode(cb.rejectionReason)})`
                        : ""}
                    </span>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(cb.receivedAt, locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(priorityTarget)}
        onOpenChange={(open) => !open && setPriorityTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {locale === "ar"
                ? "تعديل أولوية التوجيه"
                : "Update Routing Priority"}
            </DialogTitle>
            <DialogDescription>
              {priorityTarget?.displayName} ({priorityTarget?.code}) —{" "}
              {locale === "ar"
                ? "الأرقام الأصغر لها أولوية أعلى (1 إلى 999)."
                : "Lower numbers take higher priority (1–999)."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={savePriority} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="provider-priority">{t.providers.priority}</Label>
              <Input
                id="provider-priority"
                type="number"
                min={1}
                max={999}
                required
                value={priorityVal}
                onChange={(e) => setPriorityVal(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPriorityTarget(null)}
              >
                {t.merchants.cancel}
              </Button>
              <Button type="submit" disabled={busyId === priorityTarget?.id}>
                {t.merchants.save}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={simOpen} onOpenChange={setSimOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.providers.testCallback}</DialogTitle>
            <DialogDescription>
              {t.providers.callbackSubtitle}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={runCallbackSimulation} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="sim-attempt">{t.providers.simAttemptLabel}</Label>
              <select
                id="sim-attempt"
                value={simAttemptId}
                onChange={(e) => setSimAttemptId(e.target.value)}
                className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {targetAttempts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.id} ({a.providerCode} · {a.status})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sim-mode">{t.providers.simModeLabel}</Label>
                <select
                  id="sim-mode"
                  value={simMode}
                  onChange={(e) => setSimMode(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="valid_signed">Valid fresh HMAC-SHA256</option>
                  <option value="tampered_signature">
                    Tampered signature (reject)
                  </option>
                  <option value="stale_timestamp">
                    Stale timestamp 20m ago (replay block)
                  </option>
                  <option value="replay_duplicate">
                    Duplicate externalEventId (dedupe)
                  </option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sim-status">
                  {t.providers.simTargetStatusLabel}
                </Label>
                <select
                  id="sim-status"
                  value={simStatus}
                  onChange={(e) =>
                    setSimStatus(e.target.value as "succeeded" | "failed")
                  }
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="succeeded">succeeded</option>
                  <option value="failed">failed</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSimOpen(false)}
              >
                {t.merchants.cancel}
              </Button>
              <Button type="submit" disabled={simRunning || !simAttemptId}>
                {t.providers.simRunAction}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
