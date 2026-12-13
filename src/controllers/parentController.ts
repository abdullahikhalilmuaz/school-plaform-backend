
import { Request, Response } from "express";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";

import User from "../models/User";
import Guardian from "../models/Guardian";
import Student from "../models/Student";

const getSchoolId = (res: Response) => res.locals.schoolId;
const getCurrentUser = (res: Response) => res.locals.user;

const validId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const toObjectId = (id: string) => new mongoose.Types.ObjectId(id);

const syncGuardianChildren = async (
  currentSchoolId: mongoose.Types.ObjectId | string,
  guardianId: mongoose.Types.ObjectId,
  studentIds: string[],
) => {
  const uniqueIds = [...new Set(studentIds)];

  if (uniqueIds.some((id) => !validId(id))) {
    throw new Error("One or more student IDs are invalid.");
  }

  const selectedIds = uniqueIds.map(toObjectId);

  const count = selectedIds.length
    ? await Student.countDocuments({
        _id: { $in: selectedIds },
        schoolId: currentSchoolId,
      })
    : 0;

  if (count !== selectedIds.length) {
    throw new Error("One or more selected students do not belong to this school.");
  }

  await Student.updateMany(
    {
      schoolId: currentSchoolId,
      guardianIds: guardianId,
      ...(selectedIds.length ? { _id: { $nin: selectedIds } } : {}),
    },
    { $pull: { guardianIds: guardianId } },
  );

  if (selectedIds.length) {
    await Student.updateMany(
      {
        _id: { $in: selectedIds },
        schoolId: currentSchoolId,
      },
      { $addToSet: { guardianIds: guardianId } },
    );
  }

  return selectedIds.length;
};

// ADMIN: CREATE A PARENT LOGIN ACCOUNT FOR AN EXISTING GUARDIAN

export const createParentAccount = async (
  req: Request,
  res: Response,
) => {
  let createdUserId: mongoose.Types.ObjectId | null = null;

  try {
    const guardianId = String(req.params.guardianId);
    const { password, studentIds } = req.body;

    const currentSchoolId = getSchoolId(res);
    const currentUser = getCurrentUser(res);

    if (!validId(guardianId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid guardian ID.",
      });
    }

    if (!password || password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Temporary password must contain at least 8 characters.",
      });
    }

    if (
      studentIds !== undefined &&
      (!Array.isArray(studentIds) ||
        studentIds.some((id: unknown) => typeof id !== "string"))
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid student selection.",
      });
    }

    const guardian = await Guardian.findOne({
      _id: guardianId,
      schoolId: currentSchoolId,
    });

    if (!guardian) {
      return res.status(404).json({
        success: false,
        message: "Guardian not found in this school.",
      });
    }

    if (guardian.userId) {
      return res.status(409).json({
        success: false,
        message: "This guardian already has a parent login account.",
      });
    }

    if (!guardian.email?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Add an email address to this guardian before creating a login account.",
      });
    }

    const normalizedEmail = guardian.email.trim().toLowerCase();

    const existingUser = await User.findOne({
      organizationId: currentUser.organizationId,
      email: normalizedEmail,
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
    }

    // Validate the selected children before creating the account.
    if (Array.isArray(studentIds)) {
      const uniqueIds = [...new Set(studentIds)];

      if (uniqueIds.some((id: string) => !validId(id))) {
        return res.status(400).json({
          success: false,
          message: "One or more student IDs are invalid.",
        });
      }

      const count = uniqueIds.length
        ? await Student.countDocuments({
            _id: { $in: uniqueIds },
            schoolId: currentSchoolId,
          })
        : 0;

      if (count !== uniqueIds.length) {
        return res.status(400).json({
          success: false,
          message: "One or more selected students do not belong to this school.",
        });
      }
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const user = await User.create({
      organizationId: currentUser.organizationId,
      schoolIds: [currentSchoolId],
      name: guardian.name,
      email: normalizedEmail,
      password: hashedPassword,
      role: "parent",
      isActive: true,
    });

    createdUserId = user._id;

    guardian.userId = user._id;
    guardian.email = normalizedEmail;

    await guardian.save();

    // If studentIds is omitted, preserve any existing guardian-child links.
    if (Array.isArray(studentIds)) {
      await syncGuardianChildren(
        currentSchoolId,
        guardian._id,
        studentIds,
      );
    }

    const linkedChildren = await Student.countDocuments({
      schoolId: currentSchoolId,
      guardianIds: guardian._id,
    });

    return res.status(201).json({
      success: true,
      message: "Parent login account created successfully.",
      data: {
        guardianId: guardian._id,
        userId: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        linkedChildren,
      },
    });
  } catch (error: any) {
    if (createdUserId) {
      await Guardian.updateOne(
        {
          userId: createdUserId,
          schoolId: getSchoolId(res),
        },
        { $unset: { userId: 1 } },
      ).catch(() => null);

      await User.deleteOne({ _id: createdUserId }).catch(() => null);
    }

    const message = error.message || "";

    if (
      message.includes("student IDs") ||
      message.includes("selected students")
    ) {
      return res.status(400).json({
        success: false,
        message,
      });
    }

    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "A parent account with this email already exists."
          : "Unable to create parent account.",
    });
  }
};

// ADMIN: LIST PARENTS WITH ACCOUNTS

export const getParents = async (_req: Request, res: Response) => {
  try {
    const currentSchoolId = getSchoolId(res);

    const guardians = await Guardian.find({
      schoolId: currentSchoolId,
      userId: { $exists: true, $ne: null },
    })
      .populate("userId", "name email role isActive")
      .sort({ createdAt: -1 });

    const counts = await Student.aggregate([
      {
        $match: {
          schoolId: toObjectId(String(currentSchoolId)),
        },
      },
      { $unwind: "$guardianIds" },
      {
        $group: {
          _id: "$guardianIds",
          count: { $sum: 1 },
        },
      },
    ]);

    const countMap = new Map(
      counts.map((item: any) => [String(item._id), item.count]),
    );

    return res.json({
      success: true,
      count: guardians.length,
      data: guardians.map((guardian) => ({
        ...guardian.toObject(),
        linkedChildren: countMap.get(String(guardian._id)) || 0,
      })),
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to load parent accounts.",
    });
  }
};

// ADMIN: UPDATE THE CHILDREN LINKED TO A PARENT

export const updateParentChildren = async (
  req: Request,
  res: Response,
) => {
  try {
    const guardianId = String(req.params.guardianId);
    const { studentIds } = req.body;
    const currentSchoolId = getSchoolId(res);

    if (!validId(guardianId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid guardian ID.",
      });
    }

    if (
      !Array.isArray(studentIds) ||
      studentIds.some((id: unknown) => typeof id !== "string")
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid list of student IDs.",
      });
    }

    const guardian = await Guardian.findOne({
      _id: guardianId,
      schoolId: currentSchoolId,
      userId: { $exists: true, $ne: null },
    });

    if (!guardian) {
      return res.status(404).json({
        success: false,
        message: "Parent account not found in this school.",
      });
    }

    const linkedChildren = await syncGuardianChildren(
      currentSchoolId,
      guardian._id,
      studentIds,
    );

    return res.json({
      success: true,
      message: "Parent's linked children updated successfully.",
      data: {
        guardianId: guardian._id,
        linkedChildren,
      },
    });
  } catch (error: any) {
    return res.status(400).json({
      success: false,
      message: error.message || "Unable to update linked children.",
    });
  }
};

// PARENT PORTAL: GET THE AUTHENTICATED PARENT'S CHILDREN

export const getMyChildren = async (_req: Request, res: Response) => {
  try {
    const currentUser = getCurrentUser(res);
    const currentSchoolId = getSchoolId(res);

    const guardian = await Guardian.findOne({
      schoolId: currentSchoolId,
      userId: currentUser._id,
    });

    if (!guardian) {
      return res.status(404).json({
        success: false,
        message: "No guardian profile is linked to this account in this school.",
      });
    }

    const children = await Student.find({
      schoolId: currentSchoolId,
      guardianIds: guardian._id,
    })
      .select(
        "admissionNumber firstName lastName middleName gender dateOfBirth admissionDate status classId",
      )
      .populate("classId", "name level arm")
      .sort({ firstName: 1, lastName: 1 });

    return res.json({
      success: true,
      data: {
        parent: {
          guardianId: guardian._id,
          name: guardian.name,
          email: guardian.email,
          phone: guardian.phone,
          relationship: guardian.relationship,
        },
        children,
      },
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to load your children.",
    });
  }
};
