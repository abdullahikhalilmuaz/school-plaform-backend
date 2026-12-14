import { Request, Response } from "express";
import mongoose from "mongoose";

import Class from "../models/Class";
import FeeStructure from "../models/FeeStructure";
import { getFeeCategory, normalizeFeeCategory } from "../utils/feeCategory";

const getSchoolId = (res: Response) => res.locals.schoolId;

const isValidObjectId = (value: unknown): value is string =>
  typeof value === "string" && mongoose.Types.ObjectId.isValid(value);

const sendValidationError = (res: Response, message: string, status = 400) =>
  res.status(status).json({ success: false, message });

interface NormalizedFeeInput {
  name: string;
  level: string;
  feeCategory: string;
  targetClassIds: mongoose.Types.ObjectId[];
  academicSession: string;
  term: string;
  items: Array<{ title: string; amount: number; required: boolean }>;
  allowInstallments: boolean;
}

/**
 * Validates the complete fee structure against classes belonging to the
 * currently selected school. This is deliberately performed on the server;
 * frontend validation is only a convenience and is never trusted.
 */
const validateFeeInput = async (
  body: any,
  currentSchoolId: mongoose.Types.ObjectId | string,
  res: Response,
): Promise<NormalizedFeeInput | null> => {
  const name = String(body?.name || "").trim();
  const requestedLevel = String(body?.level || "").trim();
  const requestedCategory = String(body?.feeCategory || "").trim();
  const academicSession = String(body?.academicSession || "").trim();
  const term = String(body?.term || "").trim();
  const rawClassIds = body?.targetClassIds;
  const rawItems = body?.items;

  if (
    !name ||
    name.length > 160 ||
    !requestedLevel ||
    !requestedCategory ||
    !academicSession ||
    academicSession.length > 30 ||
    !["First Term", "Second Term", "Third Term"].includes(term) ||
    !Array.isArray(rawClassIds) ||
    rawClassIds.length === 0 ||
    rawClassIds.length > 100 ||
    !Array.isArray(rawItems) ||
    rawItems.length === 0 ||
    rawItems.length > 50
  ) {
    sendValidationError(
      res,
      "Name, level, fee category, target classes, academic session, valid term and fee items are required.",
    );
    return null;
  }

  if (rawClassIds.some((id: unknown) => !isValidObjectId(id))) {
    sendValidationError(res, "One or more target class IDs are invalid.");
    return null;
  }

  const uniqueIds = [...new Set(rawClassIds as string[])];
  if (uniqueIds.length !== rawClassIds.length) {
    sendValidationError(res, "A target class was selected more than once.");
    return null;
  }

  const normalizedItems: NormalizedFeeInput["items"] = [];
  for (const item of rawItems) {
    const title = typeof item?.title === "string" ? item.title.trim() : "";
    const amount = item?.amount;

    if (
      !title ||
      title.length > 120 ||
      typeof amount !== "number" ||
      !Number.isSafeInteger(amount) ||
      amount < 0 ||
      (item.required !== undefined && typeof item.required !== "boolean")
    ) {
      sendValidationError(
        res,
        "Every fee item needs a title and a valid whole-number amount in kobo.",
      );
      return null;
    }

    normalizedItems.push({
      title,
      amount,
      required: item.required !== false,
    });
  }

  const classes = await Class.find({
    _id: { $in: uniqueIds.map((id) => new mongoose.Types.ObjectId(id)) },
    schoolId: currentSchoolId,
    isActive: true,
  }).select("_id name level schoolId isActive");

  if (classes.length !== uniqueIds.length) {
    sendValidationError(
      res,
      "One or more selected classes are inactive or do not belong to this school.",
    );
    return null;
  }

  const categories = classes.map((classRecord) =>
    getFeeCategory(classRecord.name),
  );

  if (categories.some((category) => !category)) {
    const unsupported = classes
      .filter((classRecord) => !getFeeCategory(classRecord.name))
      .map((classRecord) => classRecord.name);

    sendValidationError(
      res,
      `The fee category could not be determined for: ${unsupported.join(", ")}. Correct the class name or class-category mapping before creating this fee structure.`,
    );
    return null;
  }

  const canonicalCategories = new Set(
    categories.map((category) => normalizeFeeCategory(category)),
  );

  if (canonicalCategories.size !== 1) {
    sendValidationError(
      res,
      "All target classes must belong to the same fee category. Select classes from one category only.",
    );
    return null;
  }

  const actualCategory = categories[0] as string;
  if (
    normalizeFeeCategory(requestedCategory) !==
    normalizeFeeCategory(actualCategory)
  ) {
    sendValidationError(
      res,
      `The selected classes belong to "${actualCategory}", not "${requestedCategory}". Select the matching fee category and try again.`,
    );
    return null;
  }

  const classLevels = new Set(
    classes.map((classRecord) =>
      String(classRecord.level || "")
        .trim()
        .toLowerCase(),
    ),
  );

  if (classLevels.size !== 1 || !classes[0].level) {
    sendValidationError(
      res,
      "All target classes must belong to the same academic level.",
    );
    return null;
  }

  const actualLevel = String(classes[0].level).trim();
  if (requestedLevel.toLowerCase() !== actualLevel.toLowerCase()) {
    sendValidationError(
      res,
      `The selected classes belong to the "${actualLevel}" level. The submitted level does not match.`,
    );
    return null;
  }

  return {
    name,
    level: actualLevel,
    feeCategory: actualCategory,
    targetClassIds: uniqueIds.map((id) => new mongoose.Types.ObjectId(id)),
    academicSession,
    term,
    items: normalizedItems,
    allowInstallments: body.allowInstallments === true,
  };
};

const findConflictingStructure = async (
  input: NormalizedFeeInput,
  school: mongoose.Types.ObjectId | string,
  excludeId?: mongoose.Types.ObjectId,
) => {
  const query: Record<string, any> = {
    schoolId: school,
    isActive: true,
    academicSession: input.academicSession,
    term: input.term,
    targetClassIds: { $in: input.targetClassIds },
  };

  if (excludeId) query._id = { $ne: excludeId };

  return FeeStructure.findOne(query).select(
    "_id name feeCategory targetClassIds",
  );
};

export const createFeeStructure = async (req: Request, res: Response) => {
  try {
    const currentSchoolId = getSchoolId(res);

    if (!currentSchoolId) {
      return sendValidationError(res, "A school must be selected.", 400);
    }

    const input = await validateFeeInput(req.body, currentSchoolId, res);
    if (!input) return;

    const conflict = await findConflictingStructure(input, currentSchoolId);
    if (conflict) {
      const conflictIds = new Set(
        conflict.targetClassIds.map((id: any) => String(id)),
      );
      const conflictingClasses = await Class.find({
        _id: { $in: input.targetClassIds },
        schoolId: currentSchoolId,
      }).select("name");

      return res.status(409).json({
        success: false,
        message:
          "An active fee structure already exists for one or more selected classes in this academic session and term.",
        conflict: {
          existingFeeStructure: conflict.name,
          existingCategory: conflict.feeCategory,
          classes: conflictingClasses
            .filter((item) => conflictIds.has(String(item._id)))
            .map((item) => item.name),
          academicSession: input.academicSession,
          term: input.term,
        },
      });
    }

    const record = await FeeStructure.create({
      schoolId: currentSchoolId,
      ...input,
    });

    const populated = await FeeStructure.findOne({
      _id: record._id,
      schoolId: currentSchoolId,
    }).populate("targetClassIds", "name level arm");

    return res.status(201).json({
      success: true,
      message: "Fee structure created successfully.",
      data: populated || record,
    });
  } catch (error: any) {
    console.error("Create fee structure error:", error);

    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message:
          "A conflicting fee structure already exists for one or more selected classes, session and term.",
      });
    }

    if (error instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create fee structure.",
    });
  }
};

export const updateFeeStructure = async (req: Request, res: Response) => {
  try {
    const currentSchoolId = getSchoolId(res);
    const feeStructureId = String(req.params.feeStructureId || "");

    if (!currentSchoolId) {
      return sendValidationError(res, "A school must be selected.", 400);
    }

    if (!mongoose.Types.ObjectId.isValid(feeStructureId)) {
      return sendValidationError(res, "Invalid fee structure ID.", 400);
    }

    const record = await FeeStructure.findOne({
      _id: feeStructureId,
      schoolId: currentSchoolId,
    });

    if (!record) {
      return sendValidationError(
        res,
        "Fee structure not found in this school.",
        404,
      );
    }

    const input = await validateFeeInput(req.body, currentSchoolId, res);
    if (!input) return;

    const conflict = await findConflictingStructure(
      input,
      currentSchoolId,
      record._id,
    );

    if (conflict) {
      const conflictIds = new Set(
        conflict.targetClassIds.map((id: any) => String(id)),
      );
      const conflictingClasses = await Class.find({
        _id: { $in: input.targetClassIds },
        schoolId: currentSchoolId,
      }).select("name");

      return res.status(409).json({
        success: false,
        message:
          "Another active fee structure already covers one or more selected classes for this session and term.",
        conflict: {
          existingFeeStructure: conflict.name,
          existingCategory: conflict.feeCategory,
          classes: conflictingClasses
            .filter((item) => conflictIds.has(String(item._id)))
            .map((item) => item.name),
          academicSession: input.academicSession,
          term: input.term,
        },
      });
    }

    // Update the existing document instead of replacing it. Its ID and
    // references from historical invoices/payments remain unchanged.
    record.name = input.name;
    record.level = input.level;
    record.feeCategory = input.feeCategory;
    record.targetClassIds = input.targetClassIds;
    record.academicSession = input.academicSession;
    record.term = input.term;
    record.items = input.items as any;
    record.allowInstallments = input.allowInstallments;

    await record.save();

    const populated = await FeeStructure.findOne({
      _id: record._id,
      schoolId: currentSchoolId,
    }).populate("targetClassIds", "name level arm");

    return res.json({
      success: true,
      message: "Fee structure updated successfully.",
      data: populated || record,
    });
  } catch (error: any) {
    console.error("Update fee structure error:", error);

    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message:
          "A conflicting fee structure already exists for one or more selected classes, session and term.",
      });
    }

    if (error instanceof mongoose.Error.ValidationError) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to update fee structure.",
    });
  }
};

export const getFeeStructures = async (_req: Request, res: Response) => {
  try {
    const currentSchoolId = getSchoolId(res);

    const records = await FeeStructure.find({
      schoolId: currentSchoolId,
    })
      .populate("targetClassIds", "name level arm")
      .sort({ createdAt: -1 });

    return res.json({
      success: true,
      data: records,
    });
  } catch (error) {
    console.error("Get fee structures error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load fee structures.",
    });
  }
};
