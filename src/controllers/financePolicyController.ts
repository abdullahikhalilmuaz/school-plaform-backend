
import { Request, Response } from "express";
import mongoose from "mongoose";

import SchoolFinancePolicy from "../models/SchoolFinancePolicy";
import FamilyConcession from "../models/FamilyConcession";
import Guardian from "../models/Guardian";
import Student from "../models/Student";

const getSchoolId = (res: Response) => res.locals.schoolId;
const getUserId = (res: Response) => res.locals.user?._id;

const validId = (value: string) =>
  mongoose.Types.ObjectId.isValid(value);

export const getFinancePolicy = async (_req: Request, res: Response) => {
  try {
    const records = await SchoolFinancePolicy.find({
      schoolId: getSchoolId(res),
    }).sort({ academicSession: -1, term: 1 });

    return res.json({ success: true, data: records });
  } catch (error) {
    console.error("Get finance policy error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load finance policies.",
    });
  }
};

export const saveFinancePolicy = async (req: Request, res: Response) => {
  try {
    const {
      academicSession,
      term,
      holidayDiscountEnabled,
      holidayDiscountAmount,
      holidayPaymentDeadline,
      familyBenefitEnabled,
      familyBenefitMinimumChildren,
      familyBenefitPaidChildren,
    } = req.body;

    const sessionName = String(academicSession || "").trim();
    const termName = String(term || "").trim();
    const discount = Number(holidayDiscountAmount || 0);
    const minimumChildren = Number(familyBenefitMinimumChildren ?? 5);
    const paidChildren = Number(familyBenefitPaidChildren ?? 4);

    if (!sessionName || !termName) {
      return res.status(400).json({
        success: false,
        message: "Academic session and term are required.",
      });
    }

    if (
      !Number.isSafeInteger(discount) ||
      discount < 0 ||
      !Number.isSafeInteger(minimumChildren) ||
      minimumChildren < 5 ||
      !Number.isSafeInteger(paidChildren) ||
      paidChildren < 1 ||
      paidChildren >= minimumChildren
    ) {
      return res.status(400).json({
        success: false,
        message: "The finance policy contains invalid amounts or child limits.",
      });
    }

    let deadline: Date | undefined;

    if (holidayPaymentDeadline) {
      deadline = new Date(holidayPaymentDeadline);

      if (Number.isNaN(deadline.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid holiday payment deadline.",
        });
      }
    }

    if (holidayDiscountEnabled === true && (!discount || !deadline)) {
      return res.status(400).json({
        success: false,
        message:
          "An enabled holiday discount requires an amount and payment deadline.",
      });
    }

    const policy = await SchoolFinancePolicy.findOneAndUpdate(
      {
        schoolId: getSchoolId(res),
        academicSession: sessionName,
        term: termName,
      },
      {
        $set: {
          holidayDiscountEnabled: holidayDiscountEnabled === true,
          holidayDiscountAmount: discount,
          holidayPaymentDeadline: deadline,
          familyBenefitEnabled: familyBenefitEnabled === true,
          familyBenefitMinimumChildren: minimumChildren,
          familyBenefitPaidChildren: paidChildren,
          isActive: true,
          updatedBy: getUserId(res),
        },
      },
      { new: true, upsert: true, runValidators: true },
    );

    return res.json({
      success: true,
      message: "Finance policy saved successfully.",
      data: policy,
    });
  } catch (error) {
    console.error("Save finance policy error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to save finance policy.",
    });
  }
};

export const createFamilyConcession = async (
  req: Request,
  res: Response,
) => {
  try {
    const {
      guardianId,
      studentId,
      academicSession,
      term,
      amount,
      reason,
    } = req.body;

    const currentSchoolId = getSchoolId(res);
    const cleanGuardianId = String(guardianId || "");
    const cleanStudentId = String(studentId || "");
    const cleanSession = String(academicSession || "").trim();
    const cleanTerm = String(term || "").trim();
    const concessionAmount = Number(amount);
    const cleanReason = String(reason || "").trim();

    if (
      !validId(cleanGuardianId) ||
      !validId(cleanStudentId) ||
      !cleanSession ||
      !cleanTerm ||
      !Number.isSafeInteger(concessionAmount) ||
      concessionAmount <= 0 ||
      !cleanReason
    ) {
      return res.status(400).json({
        success: false,
        message: "Complete and valid concession details are required.",
      });
    }

    const [guardian, student, policy] = await Promise.all([
      Guardian.findOne({
        _id: cleanGuardianId,
        schoolId: currentSchoolId,
      }),
      Student.findOne({
        _id: cleanStudentId,
        schoolId: currentSchoolId,
        status: "active",
        guardianIds: cleanGuardianId,
      }),
      SchoolFinancePolicy.findOne({
        schoolId: currentSchoolId,
        academicSession: cleanSession,
        term: cleanTerm,
        isActive: true,
      }),
    ]);

    if (!guardian || !student) {
      return res.status(404).json({
        success: false,
        message: "The selected parent or child was not found in this school.",
      });
    }

    if (!policy?.familyBenefitEnabled) {
      return res.status(400).json({
        success: false,
        message: "The family benefit is not enabled for this session and term.",
      });
    }

    const registeredChildren = await Student.countDocuments({
      schoolId: currentSchoolId,
      guardianIds: guardian._id,
      status: "active",
    });

    if (registeredChildren < policy.familyBenefitMinimumChildren) {
      return res.status(400).json({
        success: false,
        message: `This family has ${registeredChildren} active registered children. At least ${policy.familyBenefitMinimumChildren} are required.`,
      });
    }

    const existing = await FamilyConcession.findOne({
      schoolId: currentSchoolId,
      guardianId: guardian._id,
      studentId: student._id,
      academicSession: cleanSession,
      term: cleanTerm,
      status: { $in: ["pending", "approved", "applied"] },
    });

    if (existing) {
      return res.status(409).json({
        success: false,
        message: "A concession already exists for this child and term.",
        data: existing,
      });
    }

    const concession = await FamilyConcession.create({
      schoolId: currentSchoolId,
      guardianId: guardian._id,
      studentId: student._id,
      academicSession: cleanSession,
      term: cleanTerm,
      amount: concessionAmount,
      reason: cleanReason,
      status: "pending",
      requestedBy: getUserId(res),
    });

    return res.status(201).json({
      success: true,
      message: "Family concession submitted for approval.",
      data: concession,
    });
  } catch (error) {
    console.error("Create family concession error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to create family concession.",
    });
  }
};

export const getFamilyConcessions = async (_req: Request, res: Response) => {
  try {
    const records = await FamilyConcession.find({
      schoolId: getSchoolId(res),
    })
      .populate("guardianId", "name phone")
      .populate("studentId", "firstName lastName admissionNumber")
      .populate("approvedBy", "name email")
      .sort({ createdAt: -1 });

    return res.json({ success: true, data: records });
  } catch (error) {
    console.error("Get family concessions error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to load family concessions.",
    });
  }
};

export const reviewFamilyConcession = async (
  req: Request,
  res: Response,
) => {
  try {
    const concessionId = String(req.params.concessionId || "");
    const decision = String(req.body.decision || "");

    if (!validId(concessionId) || !["approve", "reject"].includes(decision)) {
      return res.status(400).json({
        success: false,
        message: "A valid concession ID and decision are required.",
      });
    }

    const concession = await FamilyConcession.findOne({
      _id: concessionId,
      schoolId: getSchoolId(res),
      status: "pending",
    });

    if (!concession) {
      return res.status(404).json({
        success: false,
        message: "Pending family concession not found.",
      });
    }

    if (decision === "approve") {
      const [policy, guardian, student] = await Promise.all([
        SchoolFinancePolicy.findOne({
          schoolId: getSchoolId(res),
          academicSession: concession.academicSession,
          term: concession.term,
          familyBenefitEnabled: true,
          isActive: true,
        }),
        Guardian.findOne({
          _id: concession.guardianId,
          schoolId: getSchoolId(res),
        }),
        Student.findOne({
          _id: concession.studentId,
          schoolId: getSchoolId(res),
          status: "active",
          guardianIds: concession.guardianId,
        }),
      ]);

      if (!policy || !guardian || !student) {
        return res.status(400).json({
          success: false,
          message: "The family is no longer eligible for this concession.",
        });
      }

      const childCount = await Student.countDocuments({
        schoolId: getSchoolId(res),
        guardianIds: guardian._id,
        status: "active",
      });

      if (childCount < policy.familyBenefitMinimumChildren) {
        return res.status(400).json({
          success: false,
          message: "The family no longer meets the child eligibility requirement.",
        });
      }

      concession.status = "approved";
      concession.approvedBy = getUserId(res);
      concession.approvedAt = new Date();
    } else {
      concession.status = "rejected";
    }

    await concession.save();

    return res.json({
      success: true,
      message: `Family concession ${decision === "approve" ? "approved" : "rejected"}.`,
      data: concession,
    });
  } catch (error) {
    console.error("Review family concession error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to review family concession.",
    });
  }
};
