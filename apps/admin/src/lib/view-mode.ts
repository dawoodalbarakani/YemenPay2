export type ViewMode = "list" | "grid";

export function normalizeViewMode(value: string | null | undefined): ViewMode {
  return value === "grid" ? "grid" : "list";
}

export function filterItemsByQuery<T>(
  items: readonly T[],
  query: string,
  extractFields: (item: T) => Array<string | number | null | undefined>,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];
  return items.filter((item) =>
    extractFields(item).some((field) =>
      String(field ?? "")
        .toLowerCase()
        .includes(needle),
    ),
  );
}
