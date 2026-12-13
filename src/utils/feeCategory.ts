const normalize = (value: string) =>
  value.toLowerCase().replace(/\s+/g, " ").trim();

export const getFeeCategory = (className: string): string | null => {
  const name = normalize(className);

  // Daura Smart classes
  if (/^smart a1$/.test(name) || /^smart 1b$/.test(name)) {
    return "Smart One";
  }

  if (/^smart 2[abc]$/.test(name)) {
    return "Smart Two";
  }

  if (/^smart basic 1$/.test(name)) {
    return "Smart Basic 1";
  }

  if (/^smart basic 2$/.test(name)) {
    return "Smart Basic 2";
  }

  // Primary classes: Primary 2A and Primary 2B both map to Primary 2.
  const primary = name.match(/^primary\s*(\d+)(?:\s*[a-z])?$/);
  if (primary) {
    return `Primary ${primary[1]}`;
  }

  // Junior secondary: JSS 1A and JSS 1B map to JSS 1.
  const jss = name.match(/^jss\s*(\d+)(?:\s*[a-z])?$/);
  if (jss) {
    return `JSS ${jss[1]}`;
  }

  // Senior secondary: Science and Art must remain separate.
  const sss = name.match(/^s{2,3}\s*(\d+)\s*(art|science)$/);
  if (sss) {
    return `SSS ${sss[1]} ${sss[2][0].toUpperCase()}${sss[2].slice(1)}`;
  }

  // Zango classes
  const kg = name.match(/^kg\s*(\d+)$/);
  if (kg) {
    return `KG ${kg[1]}`;
  }

  return null;
};
