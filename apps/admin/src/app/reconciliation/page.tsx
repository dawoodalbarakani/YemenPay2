"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, RefreshCw, Upload } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Textarea } from "@/components/ui/textarea";
import { humanizeCode, statusTextClass } from "@/lib/utils";

interface BatchRow {
  id: string;
  providerCode: string;
  statementDate: string;
  currency: string;
  totalItems: number;
  matchedCount: number;
  mismatchCount: number;
  status: string;
  createdAt: string;
}

interface ReconItem {
  id: string;
  batchId: string;
  paymentAttemptId: string | null;
  providerReference: string;
  providerAmountMinor: number;
  internalAmountMinor: number | null;
  currency: string;
  matchStatus: string;
  reviewDecision: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
}

export default function ReconciliationPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [activeBatch, setActiveBatch] = useState<BatchRow | null>(null);
  const [items, setItems] = useState<ReconItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [reviewItem, setReviewItem] = useState<ReconItem | null>(null);
  const [decision, setDecision] = useState<
    "approved_match" | "escalated" | "adjustment_required"
  >("approved_match");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importProvider, setImportProvider] = useState("kuraimi_sandbox");
  const [importDate, setImportDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [importCurrency, setImportCurrency] = useState("YER");
  const [importLines, setImportLines] = useState(
    "KUR-SBX-88412A,2500000\nKUR-SBX-99999Z,500000",
  );
  const [importing, setImporting] = useState(false);

  const loadBatches = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ batches: BatchRow[] }>(
        "/api/v1/dev/admin/reconciliation/batches",
      );
      setBatches(res.batches);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  async function inspectBatch(batchId: string) {
    setLoading(true);
    try {
      const res = await apiFetch<{ batch: BatchRow; items: ReconItem[] }>(
        `/api/v1/dev/admin/reconciliation/batches/${batchId}`,
      );
      setActiveBatch(res.batch);
      setItems(res.items);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }

  function openReview(item: ReconItem) {
    setReviewItem(item);
    setDecision("escalated");
    setNote("");
  }

  async function submitReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewItem) return;
    setSaving(true);
    try {
      await apiFetch(
        `/api/v1/dev/admin/reconciliation/items/${reviewItem.id}/review`,
        {
          method: "POST",
          body: JSON.stringify({ decision, note }),
        },
      );
      toast.success(`Review recorded (${humanizeCode(decision)})`);
      setReviewItem(null);
      if (activeBatch) {
        await inspectBatch(activeBatch.id);
      }
      await loadBatches();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setSaving(false);
    }
  }

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    setImporting(true);
    try {
      const parsedItems = importLines
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [ref, amountStr] = line.split(",").map((part) => part.trim());
          return {
            providerReference: ref,
            providerAmountMinor: Number.parseInt(amountStr ?? "", 10),
          };
        });

      const res = await apiFetch<{ batch: BatchRow; items: ReconItem[] }>(
        "/api/v1/dev/admin/reconciliation/batches",
        {
          method: "POST",
          body: JSON.stringify({
            providerCode: importProvider,
            statementDate: importDate,
            currency: importCurrency,
            items: parsedItems,
          }),
        },
      );
      toast.success(
        `Imported ${res.batch.totalItems} rows (${res.batch.matchedCount} matched, ${res.batch.mismatchCount} mismatches)`,
      );
      setImportOpen(false);
      setActiveBatch(res.batch);
      setItems(res.items);
      await loadBatches();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.reconciliation.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.reconciliation.subtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeBatch ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveBatch(null)}
            >
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
              <span>{t.reconciliation.close}</span>
            </Button>
          ) : (
            <Button size="sm" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4" />
              <span>
                {locale === "ar" ? "استيراد كشف" : "Import statement"}
              </span>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void (activeBatch ? inspectBatch(activeBatch.id) : loadBatches())
            }
            disabled={loading}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>{t.common.refresh}</span>
          </Button>
        </div>
      </div>

      {!activeBatch ? (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.reconciliation.batch}</TableHead>
                  <TableHead>{t.reconciliation.provider}</TableHead>
                  <TableHead>{t.reconciliation.period}</TableHead>
                  <TableHead className="text-end">
                    {t.reconciliation.totalItems}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.reconciliation.matched}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.reconciliation.mismatches}
                  </TableHead>
                  <TableHead>{t.reconciliation.status}</TableHead>
                  <TableHead className="text-end" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {batches.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="font-mono text-xs font-medium">
                      {b.id}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {b.providerCode}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {b.statementDate}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {b.totalItems}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums text-[#107c10] dark:text-[#54b054]">
                      {b.matchedCount}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums text-[#986f0b] dark:text-[#f7b955]">
                      {b.mismatchCount}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`text-xs font-medium capitalize ${statusTextClass(b.status)}`}
                      >
                        {humanizeCode(b.status)}
                      </span>
                    </TableCell>
                    <TableCell className="text-end">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void inspectBatch(b.id)}
                      >
                        {t.reconciliation.inspect}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <span>{t.reconciliation.itemsTitle}</span>
              <span className="text-muted-foreground">·</span>
              <span className="font-mono text-sm">{activeBatch.id}</span>
              <span className="text-muted-foreground">·</span>
              <span
                className={`text-xs font-medium capitalize ${statusTextClass(activeBatch.status)}`}
              >
                {humanizeCode(activeBatch.status)}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.reconciliation.internalRef}</TableHead>
                  <TableHead>{t.reconciliation.providerRef}</TableHead>
                  <TableHead className="text-end">
                    {t.reconciliation.internalAmt}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.reconciliation.providerAmt}
                  </TableHead>
                  <TableHead>{t.reconciliation.matchStatus}</TableHead>
                  <TableHead>{t.reconciliation.decision}</TableHead>
                  <TableHead className="text-end" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-xs">
                      {item.paymentAttemptId || "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {item.providerReference}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {item.internalAmountMinor ?? "—"} {item.currency}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {item.providerAmountMinor} {item.currency}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`text-xs font-medium capitalize ${statusTextClass(item.matchStatus)}`}
                      >
                        {humanizeCode(item.matchStatus)}
                      </span>
                    </TableCell>
                    <TableCell>
                      {item.reviewDecision ? (
                        <div>
                          <p
                            className={`text-xs font-medium capitalize ${statusTextClass(item.reviewDecision)}`}
                          >
                            {humanizeCode(item.reviewDecision)}
                          </p>
                          {item.reviewNote ? (
                            <p className="max-w-xs truncate text-xs text-muted-foreground">
                              {item.reviewNote}
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-end">
                      {item.matchStatus !== "matched" &&
                      !item.reviewDecision ? (
                        <Button size="sm" onClick={() => openReview(item)}>
                          {t.reconciliation.reviewAction}
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Import Statement Batch Dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {locale === "ar"
                ? "استيراد دفعة كشف مزود"
                : "Import Provider Statement Batch"}
            </DialogTitle>
            <DialogDescription>
              {locale === "ar"
                ? "أدخل سطراً لكل حركة بصيغة: مرجع_المزود,المبلغ_بأصغر_وحدة"
                : "Enter one line per row: providerReference,amountMinor (integers only)."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleImport} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="imp-provider">
                  {t.reconciliation.provider}
                </Label>
                <select
                  id="imp-provider"
                  value={importProvider}
                  onChange={(e) => setImportProvider(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="kuraimi_sandbox">kuraimi_sandbox</option>
                  <option value="jawali_sandbox">jawali_sandbox</option>
                  <option value="flosak_sandbox">flosak_sandbox</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="imp-currency">Currency</Label>
                <select
                  id="imp-currency"
                  value={importCurrency}
                  onChange={(e) => setImportCurrency(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="YER">YER</option>
                  <option value="USD">USD</option>
                  <option value="SAR">SAR</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="imp-date">{t.reconciliation.period}</Label>
              <Input
                id="imp-date"
                type="date"
                required
                value={importDate}
                onChange={(e) => setImportDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="imp-lines">
                {locale === "ar"
                  ? "أسطر الكشف (مرجع,مبلغ)"
                  : "Statement lines (ref,amountMinor)"}
              </Label>
              <Textarea
                id="imp-lines"
                required
                className="font-mono text-xs min-h-[120px]"
                value={importLines}
                onChange={(e) => setImportLines(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setImportOpen(false)}
              >
                {t.merchants.cancel}
              </Button>
              <Button type="submit" disabled={importing}>
                {locale === "ar" ? "استيراد ومطابقة" : "Import & match"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Review Mismatch Dialog */}
      <Dialog
        open={Boolean(reviewItem)}
        onOpenChange={(open) => !open && setReviewItem(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.reconciliation.reviewTitle}</DialogTitle>
            <DialogDescription>{t.reconciliation.reviewDesc}</DialogDescription>
          </DialogHeader>
          {reviewItem ? (
            <form onSubmit={submitReview} className="space-y-4">
              <div className="rounded-lg border border-border bg-secondary/40 p-3 font-mono text-xs">
                <p>
                  {reviewItem.providerReference} ·{" "}
                  {humanizeCode(reviewItem.matchStatus)}
                </p>
                <p className="mt-1 tabular-nums">
                  Internal: {reviewItem.internalAmountMinor ?? "none"} ·
                  Provider: {reviewItem.providerAmountMinor}{" "}
                  {reviewItem.currency}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="review-decision">
                  {t.reconciliation.decisionLabel}
                </Label>
                <select
                  id="review-decision"
                  value={decision}
                  onChange={(e) =>
                    setDecision(
                      e.target.value as
                        "approved_match" | "escalated" | "adjustment_required",
                    )
                  }
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="approved_match">Approved match</option>
                  <option value="escalated">Escalated</option>
                  <option value="adjustment_required">
                    Adjustment required
                  </option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="review-note">
                  {t.reconciliation.noteLabel}
                </Label>
                <Textarea
                  id="review-note"
                  required
                  minLength={8}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t.reconciliation.notePlaceholder}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setReviewItem(null)}
                >
                  {t.merchants.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={saving || note.trim().length < 8}
                >
                  {t.reconciliation.submitReview}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
