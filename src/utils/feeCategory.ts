export const normalizeFeeCategory = (
  value: string | null | undefined,
): string => {
  return (value || "").toLowerCase().replace(/\s+/g, " ").trim();
};

export const getFeeCategory = (className: string): string | null => {
  const name = (className || "").toLowerCase().replace(/\s+/g, " ").trim();

  if (/^smart a1$/.test(name) || /^smart 1b$/.test(name)) {
    return "Smart One";
  }

  if (/^smart 2[abc]$/.test(name)) {
    return "Smart Two";
  }

  if (/^smart basic 1(?:\s*[ab])?$/.test(name)) {
    return "Smart Basic 1";
  }

  if (/^smart basic 2(?:\s*[a-z])?$/.test(name)) {
    return "Smart Basic 2";
  }

  const primary = name.match(/^primary\s*(\d+)(?:\s*[a-z])?$/);

  if (primary) {
    return `Primary ${primary[1]}`;
  }

  const jss = name.match(/^jss\s*(\d+)(?:\s*[a-z])?$/);

  if (jss) {
    return `JSS ${jss[1]}`;
  }

  const sss = name.match(/^s{2,3}\s*(\d+)\s*(art|science)$/);

  if (sss) {
    const department = sss[2][0].toUpperCase() + sss[2].slice(1);

    return `SSS ${sss[1]} ${department}`;
  }

  const kg = name.match(/^kg\s*(\d+)$/);

  if (kg) {
    return `KG ${kg[1]}`;
  }

  return null;
};
