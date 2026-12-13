import { Request, Response } from "express";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";

import Staff from "../models/Staff";
import User from "../models/User";

const getSchoolId = (res: Response) => res.locals.schoolId;
const getCurrentUser = (res: Response) => res.locals.user;

const validId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const allowedAccountRoles = ["teacher", "bursar", "school_admin"];

export const createStaff = async (req: Request, res: Response) => {
  let createdUserId: mongoose.Types.ObjectId | null = null;

  try {
    const {
      name,
      email,
      password,
      staffNumber,
      category,
      designation,
      department,
      phone,
      gender,
      dateOfBirth,
      address,
      qualification,
      specialization,
      employmentType,
      employmentDate,
      role,
    } = req.body;

    const currentUser = getCurrentUser(res);
    const currentSchool = getSchoolId(res);

    if (
      !name?.trim() ||
      !email?.trim() ||
      !password ||
      !staffNumber?.trim() ||
      !designation?.trim() ||
      !phone?.trim() ||
      !category
    ) {
      return res.status(400).json({
        success: false,
        message: "Complete all required staff fields.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Temporary password must contain at least 8 characters.",
      });
    }

    if (!["teaching", "non_teaching"].includes(category)) {
      return res.status(400).json({
        success: false,
        message: "Invalid staff category.",
      });
    }

    if (!allowedAccountRoles.includes(role)) {
      return res.status(400).json({
        success: false,
        message: "Select a valid staff account role.",
      });
    }

    if (category === "teaching" && role !== "teacher") {
      return res.status(400).json({
        success: false,
        message: "Teaching staff must have the teacher account role.",
      });
    }

    if (category === "non_teaching" && role === "teacher") {
      return res.status(400).json({
        success: false,
        message: "Non-teaching staff cannot have the teacher account role.",
      });
    }

    if (
      role === "school_admin" &&
      currentUser.role !== "super_admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Only a super administrator can create school administrators.",
      });
    }

    if (
      gender &&
      !["male", "female"].includes(gender)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid gender.",
      });
    }

    if (
      employmentType &&
      !["permanent", "contract", "temporary"].includes(employmentType)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid employment type.",
      });
    }

    if (
      dateOfBirth &&
      Number.isNaN(new Date(dateOfBirth).getTime())
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid date of birth.",
      });
    }

    if (
      employmentDate &&
      Number.isNaN(new Date(employmentDate).getTime())
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid employment date.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedStaffNumber = staffNumber.trim().toUpperCase();

    const [existingUser, existingStaff] = await Promise.all([
      User.findOne({
        organizationId: currentUser.organizationId,
        email: normalizedEmail,
      }),
      Staff.findOne({
        schoolId: currentSchool,
        staffNumber: normalizedStaffNumber,
      }),
    ]);

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "An account with this email already exists.",
      });
    }

    if (existingStaff) {
      return res.status(409).json({
        success: false,
        message: "This staff number is already registered in this school.",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const user = await User.create({
      organizationId: currentUser.organizationId,
      schoolIds: [currentSchool],
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      role,
      isActive: true,
    });

    createdUserId = user._id;

    const staff = await Staff.create({
      schoolId: currentSchool,
      userId: user._id,
      staffNumber: normalizedStaffNumber,
      category,
      designation: designation.trim(),
      department: department?.trim() || undefined,
      phone: phone.trim(),
      gender: gender || undefined,
      dateOfBirth: dateOfBirth || undefined,
      address: address?.trim() || undefined,
      qualification: qualification?.trim() || undefined,
      specialization: specialization?.trim() || undefined,
      employmentType: employmentType || "permanent",
      employmentDate: employmentDate || undefined,
    });

    return res.status(201).json({
      success: true,
      message: "Staff member registered successfully.",
      data: {
        ...staff.toObject(),
        user: {
          _id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      },
    });
  } catch (error: any) {
    if (createdUserId) {
      await User.deleteOne({ _id: createdUserId }).catch(() => null);
    }

    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "This staff member or staff number already exists."
          : "Unable to register staff member.",
    });
  }
};

export const getStaff = async (req: Request, res: Response) => {
  const filter: Record<string, any> = {
    schoolId: getSchoolId(res),
  };

  if (req.query.category) {
    if (!["teaching", "non_teaching"].includes(String(req.query.category))) {
      return res.status(400).json({
        success: false,
        message: "Invalid staff category.",
      });
    }

    filter.category = String(req.query.category);
  }

  if (req.query.status) {
    filter.status = String(req.query.status);
  }

  if (req.query.search) {
    const search = String(req.query.search).trim();

    if (search) {
      const matchingUsers = await User.find({
        name: { $regex: search, $options: "i" },
      }).select("_id");

      filter.$or = [
        { staffNumber: { $regex: search, $options: "i" } },
        { designation: { $regex: search, $options: "i" } },
        { department: { $regex: search, $options: "i" } },
        { phone: { $regex: search, $options: "i" } },
        { userId: { $in: matchingUsers.map((user) => user._id) } },
      ];
    }
  }

  const records = await Staff.find(filter)
    .populate("userId", "name email role isActive")
    .sort({ createdAt: -1 });

  return res.json({
    success: true,
    count: records.length,
    data: records,
  });
};

export const getTeachers = async (_req: Request, res: Response) => {
  const records = await Staff.find({
    schoolId: getSchoolId(res),
    category: "teaching",
    status: "active",
  })
    .populate({
      path: "userId",
      match: { role: "teacher", isActive: true },
      select: "name email role",
    })
    .sort({ createdAt: -1 });

  const teachers = records.filter((record) => record.userId);

  return res.json({
    success: true,
    count: teachers.length,
    data: teachers,
  });
};

export const updateStaffStatus = async (req: Request, res: Response) => {
  try {
    const staffId = String(req.params.staffId);
    const { status } = req.body;

    if (!validId(staffId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid staff ID.",
      });
    }

    if (
      !["active", "on_leave", "suspended", "terminated"].includes(status)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid staff status.",
      });
    }

    const staff = await Staff.findOneAndUpdate(
      {
        _id: staffId,
        schoolId: getSchoolId(res),
      },
      { $set: { status } },
      { returnDocument: "after", runValidators: true }
    ).populate("userId", "name email role isActive");

    if (!staff) {
      return res.status(404).json({
        success: false,
        message: "Staff record not found in this school.",
      });
    }

    return res.json({
      success: true,
      message: "Staff status updated.",
      data: staff,
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to update staff status.",
    });
  }
};