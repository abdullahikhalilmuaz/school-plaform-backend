const cleanWords = (value: unknown): string =>
  String(value || "")
    .toLowerCase()
    .replace(/[()\[\],]/g, " ")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Canonical comparison form for categories.
 * Both "SS 1 Science" and the legacy "SSS 1 Science" map to "ss 1 science".
 */
export const normalizeFeeCategory = (
  value: string | null | undefined,
): string => {
  const normalized = cleanWords(value);
  return normalized.replace(/^sss(?=\s*\d)/, "ss");
};

/**
 * Maps a real class name to its fee category. Keep this mapping in sync with
 * frontend/src/lib/feeTargeting.ts.
 */
export const getFeeCategory = (className: string): string | null => {
  const name = cleanWords(className);

  if (!name) return null;

  // Daura nursery classes.
  if (name === "smart a1" || name === "smart 1b") return "Smart One";
  if (/^smart 2[abc]$/.test(name)) return "Smart Two";

  // Daura primary classes.
  if (/^smart basic 1(?:\s*[ab])?$/.test(name)) return "Smart Basic 1";
  if (/^smart basic 2(?:\s*[a-z])?$/.test(name)) return "Smart Basic 2";

  const primary = name.match(/^primary\s*(\d+)(?:\s*[a-z])?$/);
  if (primary) return `Primary ${primary[1]}`;

  // JSS arms share one fee category.
  const jss = name.match(/^jss\s*(\d+)(?:\s*[a-z])?$/);
  if (jss) return `JSS ${jss[1]}`;

  // Keep SS departments separate because Art and Science have different fees.
  const ssSpecial = name.match(
    /^(?:ss|sss)\s*(\d+)\s*1st term only$/,
  );
  if (ssSpecial) return `SS ${ssSpecial[1]} 1st Term Only`;

  const ss = name.match(/^(?:ss|sss)\s*(\d+)\s*(art|science)$/);
  if (ss) {
    const department = ss[2][0].toUpperCase() + ss[2].slice(1);
    return `SS ${ss[1]} ${department}`;
  }

  // Zango classes remain distinct by KG year; fee amounts can still be equal.
  const kg = name.match(/^kg\s*(\d+)$/);
  if (kg) return `KG ${kg[1]}`;

  return null;
};
