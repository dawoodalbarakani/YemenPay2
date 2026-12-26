"use client";

import * as React from "react";
import { LayoutGrid, LayoutList } from "lucide-react";
import type { ViewMode } from "@/lib/view-mode";

export function ListGridToggle({
  value,
  onChange,
  listLabel,
  gridLabel,
}: {
  value: ViewMode;
  onChange: (next: ViewMode) => void;
  listLabel: string;
  gridLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={`${listLabel} / ${gridLabel}`}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-[4px] border border-border bg-secondary/70 p-0.5"
    >
      <button
        type="button"
        aria-pressed={value === "list"}
        onClick={() => onChange("list")}
        className={
          value === "list"
            ? "inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-[3px] bg-card px-2.5 text-xs font-semibold text-foreground shadow-[var(--fluent-shadow-2)]"
            : "inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        }
      >
        <LayoutList className="h-3.5 w-3.5" />
        <span>{listLabel}</span>
      </button>
      <button
        type="button"
        aria-pressed={value === "grid"}
        onClick={() => onChange("grid")}
        className={
          value === "grid"
            ? "inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-[3px] bg-card px-2.5 text-xs font-semibold text-foreground shadow-[var(--fluent-shadow-2)]"
            : "inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        }
      >
        <LayoutGrid className="h-3.5 w-3.5" />
        <span>{gridLabel}</span>
      </button>
    </div>
  );
}
