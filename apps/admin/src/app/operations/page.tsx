"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  MessageSquareText,
  RefreshCw,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  formatDateTime,
  formatMinorAmount,
  statusTextClass,
} from "@/lib/utils";

interface UnresolvedAttempt {
  id: string;
  paymentIntentId: string;
  merchantId: string;
  merchantName: string;
  providerCode: string;
  status: string;
  providerReference: string | null;
  failureCode: string | null;
  failureMessage: string | null;
  amountMinor: number;
  currency: string;
  description: string | null;
  updatedAt: string;
}

interface CaseNote {
  id: string;
  paymentAttemptId: string;
  author: string;
  note: string;
  createdAt: string;
}

interface OpsHealthResponse {
  status: "healthy" | "attention_required";
  exitCodeEquivalent: 0 | 2;
  blockers: string[];
  counts: {
    deadLetterOutbox: number;
    staleOutbox: number;
    unknownAttempts: number;
    unknownRefunds: number;
    openDisputes: number;
    rejectedCallbacks: number;
  };
  checkedAt: string;
}

export default function OperationsPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [attempts, setAttempts] = useState<UnresolvedAttempt[]>([]);
  const [opsHealth, setOpsHealth] = useState<OpsHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [notesTarget, setNotesTarget] = useState<UnresolvedAttempt | null>(
    null,
  );
  const [notes, setNotes] = useState<CaseNote[]>([]);
  const [noteText, setNoteText] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);

  const [reconcileTarget, setReconcileTarget] =
    useState<UnresolvedAttempt | null>(null);
  const [resolution, setResolution] = useState<"succeeded" | "failed">(
    "succeeded",
  );
  const [reason, setReason] = useState("");
  const [reconciling, setReconciling] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [unresRes, healthRes] = await Promise.all([
        apiFetch<{ attempts: UnresolvedAttempt[] }>(
          "/api/v1/dev/admin/payments/unresolved",
        ),
        apiFetch<OpsHealthResponse>("/api/v1/dev/admin/ops-health"),
      ]);
      setAttempts(unresRes.attempts);
      setOpsHealth(healthRes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openNotes(attempt: UnresolvedAttempt) {
    setNotesTarget(attempt);
    setNotes([]);
    setNoteText("");
    try {
      const res = await apiFetch<{ notes: CaseNote[] }>(
        `/api/v1/dev/admin/attempts/${attempt.id}/notes`,
      );
      setNotes(res.notes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    }
  }

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    if (!notesTarget) return;
    setNoteSaving(true);
    try {
      const res = await apiFetch<{ note: CaseNote }>(
        `/api/v1/dev/admin/attempts/${notesTarget.id}/notes`,
        {
          method: "POST",
          body: JSON.stringify({ note: noteText }),
        },
      );
      setNotes((prev) => [res.note, ...prev]);
      setNoteText("");
      toast.success("Case note added");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setNoteSaving(false);
    }
  }

  function openReconcile(attempt: UnresolvedAttempt) {
    setReconcileTarget(attempt);
    setResolution("succeeded");
    setReason("");
  }

  async function handleReconcile(e: React.FormEvent) {
    e.preventDefault();
    if (!reconcileTarget) return;
    setReconciling(true);
    try {
      await apiFetch(
        `/api/v1/dev/admin/attempts/${reconcileTarget.id}/reconcile`,
        {
          method: "POST",
          body: JSON.stringify({ resolution, reason }),
        },
      );
      toast.success(`${reconcileTarget.id} → ${resolution}`);
      setReconcileTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setReconciling(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.operations.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.operations.subtitle}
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
        <p>{t.operations.safetyRule}</p>
      </div>

      {opsHealth ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity className="h-4 w-4 text-primary" />
              <span>{t.operations.healthTitle}</span>
            </CardTitle>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                opsHealth.status === "healthy"
                  ? "text-[#107c10] dark:text-[#54b054]"
                  : "text-[#986f0b] dark:text-[#f7b955]"
              }`}
            >
              {opsHealth.status === "healthy" ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" />
              )}
              <span>
                {opsHealth.status === "healthy"
                  ? t.operations.healthHealthy
                  : t.operations.healthAttention}
              </span>
            </span>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-[4px] border border-border bg-secondary/35 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {t.operations.deadLetterLabel}
              </p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                {opsHealth.counts.deadLetterOutbox}
              </p>
            </div>
            <div className="rounded-[4px] border border-border bg-secondary/35 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {t.operations.staleOutboxLabel}
              </p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                {opsHealth.counts.staleOutbox}
              </p>
            </div>
            <div className="rounded-[4px] border border-border bg-secondary/35 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {t.operations.unknownAttemptsLabel}
              </p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-[#986f0b] dark:text-[#f7b955]">
                {opsHealth.counts.unknownAttempts}
              </p>
            </div>
            <div className="rounded-[4px] border border-border bg-secondary/35 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {t.operations.unknownRefundsLabel}
              </p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                {opsHealth.counts.unknownRefunds}
              </p>
            </div>
            <div className="rounded-[4px] border border-border bg-secondary/35 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {t.operations.openDisputesLabel}
              </p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                {opsHealth.counts.openDisputes}
              </p>
            </div>
            <div className="rounded-[4px] border border-border bg-secondary/35 px-3 py-2">
              <p className="text-[11px] text-muted-foreground">
                {t.operations.rejectedCallbacksLabel}
              </p>
              <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                {opsHealth.counts.rejectedCallbacks}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {!loading && attempts.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.operations.emptyTitle}</CardTitle>
            <CardDescription>{t.operations.emptyDesc}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.operations.attempt}</TableHead>
                  <TableHead>{t.operations.merchant}</TableHead>
                  <TableHead>{t.operations.provider}</TableHead>
                  <TableHead className="text-end">
                    {t.operations.amount}
                  </TableHead>
                  <TableHead>{t.operations.status}</TableHead>
                  <TableHead>{t.operations.updated}</TableHead>
                  <TableHead className="text-end">
                    {t.operations.actions}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {attempts.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <p className="font-mono text-xs font-medium">{a.id}</p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {a.paymentIntentId}
                      </p>
                    </TableCell>
                    <TableCell className="text-sm">{a.merchantName}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {a.providerCode}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {formatMinorAmount(a.amountMinor, a.currency, locale)}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`text-xs font-medium capitalize ${statusTextClass(a.status)}`}
                      >
                        {a.status}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(a.updatedAt, locale)}
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void openNotes(a)}
                        >
                          <MessageSquareText className="h-3.5 w-3.5" />
                          <span>{t.operations.notes}</span>
                        </Button>
                        <Button size="sm" onClick={() => openReconcile(a)}>
                          {t.operations.reconcile}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Notes Dialog */}
      <Dialog
        open={Boolean(notesTarget)}
        onOpenChange={(open) => !open && setNotesTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.operations.notesTitle}</DialogTitle>
            <DialogDescription>
              {t.operations.notesDesc}{" "}
              <span className="font-mono">{notesTarget?.id}</span>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <form onSubmit={handleAddNote} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="case-note">{t.operations.addNoteLabel}</Label>
                <Textarea
                  id="case-note"
                  required
                  minLength={5}
                  maxLength={1000}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder={t.operations.addNotePlaceholder}
                />
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={noteSaving || noteText.trim().length < 5}
              >
                {t.operations.addNoteAction}
              </Button>
            </form>

            <Separator />

            <div className="max-h-60 space-y-3 overflow-y-auto">
              {notes.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t.operations.noNotes}
                </p>
              ) : (
                notes.map((n) => (
                  <div
                    key={n.id}
                    className="rounded-lg border border-border bg-secondary/40 p-3 text-sm"
                  >
                    <p>{n.note}</p>
                    <p className="mt-1.5 font-mono text-xs text-muted-foreground">
                      {n.author} · {formatDateTime(n.createdAt, locale)}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Manual Reconcile Dialog */}
      <Dialog
        open={Boolean(reconcileTarget)}
        onOpenChange={(open) => !open && setReconcileTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.operations.reconcileTitle}</DialogTitle>
            <DialogDescription>{t.operations.reconcileDesc}</DialogDescription>
          </DialogHeader>
          {reconcileTarget ? (
            <form onSubmit={handleReconcile} className="space-y-4">
              <div className="rounded-lg border border-border bg-secondary/40 p-3 text-xs">
                <p className="font-mono font-medium">
                  {reconcileTarget.id} · {reconcileTarget.providerCode}
                </p>
                <p className="mt-1 font-mono tabular-nums">
                  {formatMinorAmount(
                    reconcileTarget.amountMinor,
                    reconcileTarget.currency,
                    locale,
                  )}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reconcile-resolution">
                  {t.operations.resolutionLabel}
                </Label>
                <select
                  id="reconcile-resolution"
                  value={resolution}
                  onChange={(e) =>
                    setResolution(e.target.value as "succeeded" | "failed")
                  }
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="succeeded">
                    {t.operations.markSucceeded}
                  </option>
                  <option value="failed">{t.operations.markFailed}</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reconcile-reason">
                  {t.operations.reasonLabel}
                </Label>
                <Textarea
                  id="reconcile-reason"
                  required
                  minLength={12}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t.operations.reasonPlaceholder}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setReconcileTarget(null)}
                >
                  {t.merchants.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={reconciling || reason.trim().length < 12}
                >
                  {t.operations.confirmReconcile}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
