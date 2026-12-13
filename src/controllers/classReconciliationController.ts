import { Request, Response } from "express";
import mongoose from "mongoose";
import Class from "../models/Class";

const OFFICIAL_CLASSES = [
  { name: "JSS 1A", level: "Secondary", arm: "JSS 1A" },
  { name: "JSS 1B", level: "Secondary", arm: "JSS 1B" },
  { name: "JSS 2A", level: "Secondary", arm: "JSS 2A" },
  { name: "JSS 2B", level: "Secondary", arm: "JSS 2B" },
  { name: "JSS 3A", level: "Secondary", arm: "JSS 3A" },
  { name: "JSS 3B", level: "Secondary", arm: "JSS 3B" },
  {
    name: "SS 1 (1st Term Only)",
    level: "Secondary",
    arm: "SS 1 (1st Term Only)",
  },
  { name: "SS 1 Art", level: "Secondary", arm: "SS 1 Art" },
  { name: "SS 1 Science", level: "Secondary", arm: "SS 1 Science" },
  { name: "SS 2 Art", level: "Secondary", arm: "SS 2 Art" },
  { name: "SS 2 Science", level: "Secondary", arm: "SS 2 Science" },
  { name: "SS 3 Art", level: "Secondary", arm: "SS 3 Art" },
  { name: "SS 3 Science", level: "Secondary", arm: "SS 3 Science" },

  { name: "Smart A1", level: "Nursery", arm: "Smart A1" },
  { name: "Smart 1B", level: "Nursery", arm: "Smart 1B" },
  { name: "Smart 2A", level: "Nursery", arm: "Smart 2A" },
  { name: "Smart 2B", level: "Nursery", arm: "Smart 2B" },
  { name: "Smart 2C", level: "Nursery", arm: "Smart 2C" },

  { name: "Smart Basic 1A", level: "Primary", arm: "Smart Basic 1A" },
  { name: "Smart Basic 1B", level: "Primary", arm: "Smart Basic 1B" },
  { name: "Smart Basic 2", level: "Primary", arm: "Smart Basic 2" },
  { name: "Primary 1", level: "Primary", arm: "Primary 1" },
  { name: "Primary 2A", level: "Primary", arm: "Primary 2A" },
  { name: "Primary 2B", level: "Primary", arm: "Primary 2B" },
  { name: "Primary 3A", level: "Primary", arm: "Primary 3A" },
  { name: "Primary 3B", level: "Primary", arm: "Primary 3B" },
  { name: "Primary 4A", level: "Primary", arm: "Primary 4A" },
  { name: "Primary 4B", level: "Primary", arm: "Primary 4B" },
];

const normalize = (value: string) =>
  value.trim().toLowerCase().replace(/\s+/g, " ");

const normalizeKey = (value: unknown) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const getSchoolId = (res: Response) => res.locals.schoolId;

const buildPlan = async (schoolId: mongoose.Types.ObjectId) => {
  const existing = await Class.find({ schoolId }).lean();

  const usedIds = new Set<string>();

  const plan: Array<{
    action: "keep" | "rename" | "add" | "conflict";
    officialName: string;
    classId?: string;
    currentName?: string;
    level: string;
    arm: string;
    reason?: string;
  }> = [];

  for (const official of OFFICIAL_CLASSES) {
    const officialKey = normalizeKey(official.name);
    const officialLevel = normalizeKey(official.level);
    const officialArm = normalizeKey(official.arm);

    // Match using the name, arm, or their combination.
    const matches = existing.filter((item: any) => {
      const itemLevel = normalizeKey(item.level);

      if (itemLevel !== officialLevel) return false;

      const nameKey = normalizeKey(item.name);
      const armKey = normalizeKey(item.arm);
      const combinedKey = normalizeKey(`${item.name}${item.arm}`);

      return (
        nameKey === officialKey ||
        armKey === officialKey ||
        combinedKey === officialKey
      );
    });

    if (matches.length > 1) {
      plan.push({
        action: "conflict",
        officialName: official.name,
        level: official.level,
        arm: official.arm,
        reason:
          "Multiple existing classes appear to match this official class. Manual review is required.",
      });
      continue;
    }

    if (matches.length === 1) {
      const match = matches[0];
      const classId = String(match._id);

      if (usedIds.has(classId)) {
        plan.push({
          action: "conflict",
          officialName: official.name,
          currentName: match.name,
          classId,
          level: official.level,
          arm: official.arm,
          reason:
            "This existing class has already been matched to another official class.",
        });
        continue;
      }

      // Check whether another record already owns the target identity.
      const collision = existing.find(
        (item: any) =>
          String(item._id) !== classId &&
          normalizeKey(item.level) === officialLevel &&
          normalizeKey(item.arm) === officialArm,
      );

      if (collision) {
        plan.push({
          action: "conflict",
          officialName: official.name,
          currentName: match.name,
          classId,
          level: official.level,
          arm: official.arm,
          reason: `Another class (${collision.name}) already uses the official level and arm.`,
        });
        continue;
      }

      usedIds.add(classId);

      const same =
        match.name === official.name &&
        match.level === official.level &&
        match.arm === official.arm;

      plan.push({
        action: same ? "keep" : "rename",
        officialName: official.name,
        currentName: match.name,
        classId,
        level: official.level,
        arm: official.arm,
      });

      continue;
    }

    // No name/arm match. Check for an existing target identity.
    const collision = existing.find(
      (item: any) =>
        normalizeKey(item.level) === officialLevel &&
        normalizeKey(item.arm) === officialArm,
    );

    if (collision) {
      plan.push({
        action: "conflict",
        officialName: official.name,
        currentName: collision.name,
        classId: String(collision._id),
        level: official.level,
        arm: official.arm,
        reason:
          "Another class already uses this official level and arm combination.",
      });
      continue;
    }

    plan.push({
      action: "add",
      officialName: official.name,
      level: official.level,
      arm: official.arm,
    });
  }

  return {
    plan,
    existingCount: existing.length,
    officialCount: OFFICIAL_CLASSES.length,
    keepCount: plan.filter((item) => item.action === "keep").length,
    renameCount: plan.filter((item) => item.action === "rename").length,
    addCount: plan.filter((item) => item.action === "add").length,
    conflictCount: plan.filter((item) => item.action === "conflict").length,
  };
};

export const previewClassReconciliation = async (
  _req: Request,
  res: Response,
) => {
  try {
    const schoolId = getSchoolId(res);

    if (!schoolId) {
      return res.status(400).json({
        success: false,
        message: "Select a school first.",
      });
    }

    const result = await buildPlan(schoolId);

    return res.json({
      success: true,
      message: "Class reconciliation preview generated.",
      data: result,
    });
  } catch (error) {
    console.error("Class reconciliation preview error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to generate class reconciliation preview.",
    });
  }
};

export const applyClassReconciliation = async (
  _req: Request,
  res: Response,
) => {
  const session = await mongoose.startSession();

  try {
    const schoolId = getSchoolId(res);

    if (!schoolId) {
      return res.status(400).json({
        success: false,
        message: "Select a school first.",
      });
    }

    let result: Awaited<ReturnType<typeof buildPlan>> | undefined;

    await session.withTransaction(async () => {
      // Rebuild the plan immediately before applying it.
      result = await buildPlan(schoolId);

      if (result.conflictCount > 0) {
        throw new Error(
          "CLASS_RECONCILIATION_CONFLICT: Resolve the conflicts shown in preview first.",
        );
      }

      for (const item of result.plan) {
        if (item.action === "keep") continue;

        if (item.action === "rename" && item.classId) {
          await Class.updateOne(
            {
              _id: item.classId,
              schoolId,
            },
            {
              $set: {
                name: item.officialName,
                level: item.level,
                arm: item.arm,
              },
            },
            { session },
          );
        }

        if (item.action === "add") {
          await Class.create(
            [
              {
                schoolId,
                name: item.officialName,
                level: item.level,
                arm: item.arm,
                capacity: 40,
                isActive: true,
              },
            ],
            { session },
          );
        }
      }
    });

    return res.json({
      success: true,
      message: "Class reconciliation completed.",
      data: result,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Reconciliation failed.";

    if (message.startsWith("CLASS_RECONCILIATION_CONFLICT:")) {
      return res.status(409).json({
        success: false,
        message: message.replace("CLASS_RECONCILIATION_CONFLICT: ", ""),
      });
    }

    console.error("Class reconciliation apply error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to apply class reconciliation.",
    });
  } finally {
    await session.endSession();
  }
};
