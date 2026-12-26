export type ViewMode = "list" | "grid";

export function normalizeViewMode(raw?: string | null): ViewMode {
  return raw === "grid" ? "grid" : "list";
}

export function filterItemsByQuery<
  T extends { effectiveStatus?: string; status?: string },
>(
  items: readonly T[],
  query: string,
  statusFilter: string,
  getSearchFields: (item: T) => Array<string | null | undefined>,
): T[] {
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedStatus = statusFilter.trim().toLowerCase();

  return items.filter((item) => {
    const itemStatus = (
      item.effectiveStatus ??
      item.status ??
      ""
    ).toLowerCase();
    if (normalizedStatus && normalizedStatus !== "all") {
      if (itemStatus !== normalizedStatus) return false;
    }
    if (!normalizedQuery) return true;
    return getSearchFields(item).some((field) =>
      String(field ?? "")
        .toLowerCase()
        .includes(normalizedQuery),
    );
  });
}
