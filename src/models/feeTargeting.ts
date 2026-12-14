export interface ClassOption {
  _id: string;
  name: string;
  level?: string;
  arm?: string;
  isActive?: boolean;
}

export interface StudentOption {
  _id: string;
  firstName: string;
  lastName: string;
  admissionNumber?: string;
  classId?: string | { _id?: string; id?: string } | null;
  status?: string;
}

export type TargetClassValue =
  | string
  | { _id?: string; id?: string }
  | null
  | undefined;

export interface FeeStructureTarget {
  _id: string;
  name: string;
  feeCategory?: string;
  targetClassIds?: TargetClassValue[];
  level?: string;
  term?: string;
  academicSession?: string;
  items?: Array<{ title: string; amount: number; required: boolean }>;
  allowInstallments?: boolean;
  isActive?: boolean;
}

const normalizeWords = (value: unknown): string =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[()\[\],]/g, " ")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export const normalizeFeeCategory = (value: unknown): string => {
  return normalizeWords(value).replace(/^sss(?=\s*\d)/, "ss");
};

export const getFeeCategory = (className: string): string => {
  const name = normalizeWords(className);

  if (!name) return "";

  if (name === "smart a1" || name === "smart 1b") return "Smart One";
  if (/^smart 2[abc]$/.test(name)) return "Smart Two";

  if (/^smart basic 1(?:\s*[ab])?$/.test(name)) {
    return "Smart Basic 1";
  }

  if (/^smart basic 2(?:\s*[a-z])?$/.test(name)) {
    return "Smart Basic 2";
  }

  const primary = name.match(/^primary\s*(\d+)(?:\s*[a-z])?$/);
  if (primary) return `Primary ${primary[1]}`;

  const jss = name.match(/^jss\s*(\d+)(?:\s*[a-z])?$/);
  if (jss) return `JSS ${jss[1]}`;

  const ssSpecial = name.match(
    /^(?:ss|sss)\s*(\d+)\s*1st term only$/,
  );
  if (ssSpecial) return `SS ${ssSpecial[1]} 1st Term Only`;

  const ss = name.match(/^(?:ss|sss)\s*(\d+)\s*(art|science)$/);
  if (ss) {
    const department = ss[2][0].toUpperCase() + ss[2].slice(1);
    return `SS ${ss[1]} ${department}`;
  }

  const kg = name.match(/^kg\s*(\d+)$/);
  if (kg) return `KG ${kg[1]}`;

  return "";
};

export const extractClassId = (value: TargetClassValue): string => {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    return String(value._id || value.id || "").trim();
  }
  return "";
};

export const resolveTargetClassIds = (
  fee: FeeStructureTarget | null,
  classes: ClassOption[],
): string[] => {
  if (!fee) return [];

  const available = new Set(
    classes
      .filter((item) => item.isActive !== false)
      .map((item) => String(item._id)),
  );

  const savedIds = Array.isArray(fee.targetClassIds)
    ? fee.targetClassIds
        .map(extractClassId)
        .filter((id) => id && available.has(id))
    : [];

  // Saved class IDs are authoritative when present. Resolve both raw ObjectId
  // strings and populated { _id, name, ... } objects from Mongoose.
  if (savedIds.length > 0) return [...new Set(savedIds)];

  // Legacy fallback is allowed only when the fee category is known.
  const category = normalizeFeeCategory(fee.feeCategory);
  if (!category) return [];

  return classes
    .filter(
      (classItem) =>
        classItem.isActive !== false &&
        normalizeFeeCategory(getFeeCategory(classItem.name)) === category,
    )
    .map((classItem) => String(classItem._id));
};

export const getEligibleClasses = (
  classes: ClassOption[],
  targetClassIds: string[],
): ClassOption[] => {
  const targets = new Set(targetClassIds.map(String));

  return classes.filter(
    (classItem) =>
      classItem.isActive !== false && targets.has(String(classItem._id)),
  );
};

export const getEligibleStudents = (
  students: StudentOption[],
  targetClassIds: Set<string>,
): StudentOption[] => {
  return students.filter((student) => {
    if (student.status && student.status !== "active") return false;

    const classId =
      typeof student.classId === "object" && student.classId
        ? student.classId._id || student.classId.id
        : student.classId;

    return targetClassIds.has(String(classId || ""));
  });
};
