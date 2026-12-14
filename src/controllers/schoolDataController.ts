import { Request, Response } from "express";
import mongoose from "mongoose";

import Class from "../models/Class";
import Guardian from "../models/Guardian";
import Student from "../models/Student";
import FeeStructure from "../models/FeeStructure";
import Staff from "../models/Staff";
import User from "../models/User";

const schoolId = (res: Response) => res.locals.schoolId;

const validId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const objectId = (id: string) => new mongoose.Types.ObjectId(id);

// CLASSES

export const createClass = async (req: Request, res: Response) => {
  try {
    const { name, level, arm, capacity } = req.body;

    if (!name?.trim() || !level?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Class name and level are required.",
      });
    }

    const parsedCapacity = Number(capacity ?? 40);

    if (
      !Number.isInteger(parsedCapacity) ||
      parsedCapacity < 1 ||
      parsedCapacity > 500
    ) {
      return res.status(400).json({
        success: false,
        message: "Class capacity must be between 1 and 500.",
      });
    }

    const record = await Class.create({
      schoolId: schoolId(res),
      name: name.trim(),
      level: level.trim(),
      arm: String(arm || "A")
        .trim()
        .toUpperCase(),
      capacity: parsedCapacity,
    });

    return res.status(201).json({
      success: true,
      data: { ...record.toObject(), studentCount: 0 },
    });
  } catch (error: any) {
    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "This class and arm already exist."
          : "Unable to create class.",
    });
  }
};

export const getClasses = async (_req: Request, res: Response) => {
  try {
    const currentSchoolId = schoolId(res);

    const [records, studentCounts] = await Promise.all([
      Class.find({
        schoolId: currentSchoolId,
        isActive: true,
      })
        .populate("classTeacher", "name email")
        .sort({ level: 1, name: 1 }),

      Student.aggregate([
        {
          $match: {
            schoolId: objectId(String(currentSchoolId)),
          },
        },
        {
          $group: {
            _id: "$classId",
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const countMap = new Map<string, number>(
      studentCounts.map(
        (item: { _id: mongoose.Types.ObjectId; count: number }) => [
          String(item._id),
          item.count,
        ],
      ),
    );

    const data = records.map((record) => ({
      ...record.toObject(),
      studentCount: countMap.get(String(record._id)) || 0,
    }));

    return res.json({
      success: true,
      data,
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to load classes.",
    });
  }
};

export const updateClass = async (req: Request, res: Response) => {
  try {
    const classId = String(req.params.classId);
    const currentSchoolId = schoolId(res);

    if (!validId(classId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid class ID.",
      });
    }

    const selectedClass = await Class.findOne({
      _id: classId,
      schoolId: currentSchoolId,
      isActive: true,
    });

    if (!selectedClass) {
      return res.status(404).json({
        success: false,
        message: "Class not found in this school.",
      });
    }

    const { name, level, arm, capacity } = req.body;

    const nextName =
      name !== undefined ? String(name).trim() : selectedClass.name;
    const nextLevel =
      level !== undefined ? String(level).trim() : selectedClass.level;
    const nextArm =
      arm !== undefined ? String(arm).trim().toUpperCase() : selectedClass.arm;
    const nextCapacity =
      capacity !== undefined ? Number(capacity) : selectedClass.capacity;

    if (!nextName || !nextLevel || !nextArm) {
      return res.status(400).json({
        success: false,
        message: "Class name, level and arm are required.",
      });
    }

    if (
      !Number.isInteger(nextCapacity) ||
      nextCapacity < 1 ||
      nextCapacity > 500
    ) {
      return res.status(400).json({
        success: false,
        message: "Class capacity must be between 1 and 500.",
      });
    }

    const duplicate = await Class.findOne({
      _id: { $ne: selectedClass._id },
      schoolId: currentSchoolId,
      level: nextLevel,
      arm: nextArm,
    });

    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: "Another class already uses this level and arm.",
      });
    }

    selectedClass.name = nextName;
    selectedClass.level = nextLevel;
    selectedClass.arm = nextArm;
    selectedClass.capacity = nextCapacity;

    await selectedClass.save();

    const updated = await Class.findById(selectedClass._id).populate(
      "classTeacher",
      "name email",
    );

    return res.json({
      success: true,
      message: "Class updated successfully.",
      data: updated,
    });
  } catch (error: any) {
    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "Another class already uses this level and arm."
          : "Unable to update class.",
    });
  }
};

/**
 * Safely deletes a class only when no records depend on it.
 * Students, class-subject assignments, attendance and invoices
 * are checked before deletion.
 */
export const deleteClass = async (req: Request, res: Response) => {
  try {
    const classId = String(req.params.classId);
    const currentSchoolId = schoolId(res);

    if (!validId(classId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid class ID.",
      });
    }

    const selectedClass = await Class.findOne({
      _id: classId,
      schoolId: currentSchoolId,
    });

    if (!selectedClass) {
      return res.status(404).json({
        success: false,
        message: "Class not found in this school.",
      });
    }

    const classObjectId = objectId(classId);

    const [students, classSubjects, attendances, invoices] = await Promise.all([
      Student.countDocuments({
        schoolId: currentSchoolId,
        classId: classObjectId,
      }),

      mongoose.connection
        .collection("classsubjects")
        .countDocuments({ classId: classObjectId }),

      mongoose.connection
        .collection("attendances")
        .countDocuments({ classId: classObjectId }),

      mongoose.connection
        .collection("studentinvoices")
        .countDocuments({ classId: classObjectId }),
    ]);

    const dependencies = {
      students,
      classSubjectAssignments: classSubjects,
      attendanceRecords: attendances,
      invoices,
    };

    const hasDependencies = Object.values(dependencies).some(
      (count) => count > 0,
    );

    if (hasDependencies) {
      return res.status(409).json({
        success: false,
        message:
          "This class cannot be deleted because other school records depend on it. Remove or reassign those records first.",
        dependencies,
      });
    }

    await Class.deleteOne({
      _id: classObjectId,
      schoolId: currentSchoolId,
    });

    return res.json({
      success: true,
      message: "Class deleted successfully.",
      data: { classId },
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to delete class.",
    });
  }
};

export const assignClassTeacher = async (req: Request, res: Response) => {
  try {
    const classId = String(req.params.classId);
    const { teacherId } = req.body;
    const currentSchoolId = schoolId(res);

    if (!validId(classId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid class ID.",
      });
    }

    const selectedClass = await Class.findOne({
      _id: classId,
      schoolId: currentSchoolId,
      isActive: true,
    });

    if (!selectedClass) {
      return res.status(404).json({
        success: false,
        message: "Class not found in this school.",
      });
    }

    if (!teacherId) {
      selectedClass.classTeacher = undefined;
      await selectedClass.save();

      return res.json({
        success: true,
        message: "Class teacher assignment removed.",
        data: await Class.findById(selectedClass._id).populate(
          "classTeacher",
          "name email",
        ),
      });
    }

    if (!validId(String(teacherId))) {
      return res.status(400).json({
        success: false,
        message: "Invalid teacher ID.",
      });
    }

    const [teacher, staffRecord] = await Promise.all([
      User.findOne({
        _id: teacherId,
        organizationId: res.locals.user.organizationId,
        schoolIds: currentSchoolId,
        role: "teacher",
        isActive: true,
      }),

      Staff.findOne({
        schoolId: currentSchoolId,
        userId: teacherId,
        category: "teaching",
        status: "active",
      }),
    ]);

    if (!teacher || !staffRecord) {
      return res.status(400).json({
        success: false,
        message: "Selected user is not an active teacher in this school.",
      });
    }

    selectedClass.classTeacher = teacher._id;
    await selectedClass.save();

    const updatedClass = await Class.findById(selectedClass._id).populate(
      "classTeacher",
      "name email",
    );

    return res.json({
      success: true,
      message: "Class teacher assigned successfully.",
      data: updatedClass,
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to assign class teacher.",
    });
  }
};

// GUARDIANS

export const createGuardian = async (req: Request, res: Response) => {
  try {
    const {
      name,
      phone,
      email,
      alternatePhone,
      address,
      occupation,
      relationship,
    } = req.body;

    const cleanName = String(name || "").trim();
    const cleanPhone = String(phone || "").trim();
    const cleanEmail = String(email || "")
      .trim()
      .toLowerCase();

    if (!cleanName || !cleanPhone) {
      return res.status(400).json({
        success: false,
        message: "Parent name and phone number are required.",
      });
    }

    if (cleanName.length > 120 || cleanPhone.length > 30) {
      return res.status(400).json({
        success: false,
        message: "Name or phone number exceeds the allowed length.",
      });
    }

    if (
      cleanEmail &&
      (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
        cleanEmail.length > 254)
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid email address.",
      });
    }

    const record = await Guardian.create({
      schoolId: schoolId(res),
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail || undefined,
      alternatePhone: String(alternatePhone || "").trim() || undefined,
      address: String(address || "").trim() || undefined,
      occupation: String(occupation || "").trim() || undefined,
      relationship: String(relationship || "Parent").trim(),
    });

    return res.status(201).json({
      success: true,
      message: "Parent/guardian registered successfully.",
      data: record,
    });
  } catch (error: any) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "A record with these details already exists.",
      });
    }

    console.error("Create guardian error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to register parent/guardian.",
    });
  }
};

export const getGuardians = async (_req: Request, res: Response) => {
  try {
    const records = await Guardian.find({
      schoolId: schoolId(res),
    }).sort({ createdAt: -1 });

    return res.json({ success: true, data: records });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to load guardians.",
    });
  }
};

// STUDENTS

export const createStudent = async (req: Request, res: Response) => {
  try {
    const {
      admissionNumber,
      firstName,
      lastName,
      middleName,
      gender,
      dateOfBirth,
      classId,
      guardianIds,
    } = req.body;

    if (!admissionNumber || !firstName || !lastName || !gender || !classId) {
      return res.status(400).json({
        success: false,
        message: "Admission number, name, gender and class are required.",
      });
    }

    if (!["male", "female"].includes(gender)) {
      return res.status(400).json({
        success: false,
        message: "Invalid gender.",
      });
    }

    if (!validId(classId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid class ID.",
      });
    }

    const selectedClass = await Class.findOne({
      _id: classId,
      schoolId: schoolId(res),
      isActive: true,
    });

    if (!selectedClass) {
      return res.status(400).json({
        success: false,
        message: "Selected class does not belong to this school.",
      });
    }

    const guardians = Array.isArray(guardianIds) ? guardianIds : [];

    if (guardians.some((id: string) => !validId(id))) {
      return res.status(400).json({
        success: false,
        message: "One or more guardian IDs are invalid.",
      });
    }

    const guardianCount = await Guardian.countDocuments({
      _id: { $in: guardians },
      schoolId: schoolId(res),
    });

    if (guardianCount !== guardians.length) {
      return res.status(400).json({
        success: false,
        message: "One or more guardians do not belong to this school.",
      });
    }

    const record = await Student.create({
      schoolId: schoolId(res),
      admissionNumber,
      firstName,
      lastName,
      middleName,
      gender,
      dateOfBirth,
      classId,
      guardianIds: guardians,
    });

    return res.status(201).json({
      success: true,
      data: record,
    });
  } catch (error: any) {
    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "Admission number already exists in this school."
          : "Unable to register student.",
    });
  }
};

export const getStudents = async (req: Request, res: Response) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

    const filter: Record<string, any> = {
      schoolId: schoolId(res),
    };

    if (req.query.classId) {
      if (!validId(String(req.query.classId))) {
        return res.status(400).json({
          success: false,
          message: "Invalid class ID.",
        });
      }

      filter.classId = req.query.classId;
    }

    if (req.query.search) {
      const search = String(req.query.search).trim().slice(0, 80);

      filter.$or = [
        { firstName: { $regex: search, $options: "i" } },
        { lastName: { $regex: search, $options: "i" } },
        { admissionNumber: { $regex: search, $options: "i" } },
      ];
    }

    const [records, total] = await Promise.all([
      Student.find(filter)
        .populate("classId", "name level arm")
        .populate("guardianIds", "name phone email")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),

      Student.countDocuments(filter),
    ]);

    return res.json({
      success: true,
      data: records,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit),
      },
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to load students.",
    });
  }
};

export const assignStudentClass = async (req: Request, res: Response) => {
  try {
    const studentId = String(req.params.studentId || "");
    const classId = String(req.body.classId || "");
    const currentSchoolId = schoolId(res);

    if (!validId(studentId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid student ID.",
      });
    }

    if (!validId(classId)) {
      return res.status(400).json({
        success: false,
        message: "Select a valid class.",
      });
    }

    const [student, selectedClass] = await Promise.all([
      Student.findOne({
        _id: studentId,
        schoolId: currentSchoolId,
      }),

      Class.findOne({
        _id: classId,
        schoolId: currentSchoolId,
        isActive: true,
      }),
    ]);

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found in this school.",
      });
    }

    if (!selectedClass) {
      return res.status(400).json({
        success: false,
        message:
          "Selected class is not active or does not belong to this school.",
      });
    }

    student.classId = selectedClass._id;
    await student.save();

    const updatedStudent = await Student.findOne({
      _id: student._id,
      schoolId: currentSchoolId,
    })
      .populate("classId", "name level arm")
      .populate("guardianIds", "name phone email");

    return res.json({
      success: true,
      message: "Student class assigned successfully.",
      data: updatedStudent,
    });
  } catch (error) {
    console.error("Assign student class error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to assign student class.",
    });
  }
};

// FEE STRUCTURES

export const createFeeStructure = async (req: Request, res: Response) => {
  try {
    const {
      name,
      level,
      feeCategory,
      targetClassIds,
      academicSession,
      term,
      items,
      allowInstallments,
    } = req.body;

    const currentSchoolId = schoolId(res);

    const cleanName = String(name || "").trim();
    const cleanLevel = String(level || "").trim();
    const cleanCategory = String(feeCategory || "").trim();
    const cleanSession = String(academicSession || "").trim();
    const cleanTerm = String(term || "").trim();

    if (
      !cleanName ||
      !cleanLevel ||
      !cleanCategory ||
      !cleanSession ||
      !cleanTerm ||
      !Array.isArray(targetClassIds) ||
      targetClassIds.length === 0 ||
      !Array.isArray(items) ||
      items.length === 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Name, level, fee category, target classes, session, term and fee items are required.",
      });
    }

    if (
      targetClassIds.length > 100 ||
      targetClassIds.some(
        (id: unknown) => typeof id !== "string" || !validId(id),
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "One or more target class IDs are invalid.",
      });
    }

    const uniqueClassIds = [...new Set(targetClassIds.map((id: string) => id))];

    if (uniqueClassIds.length !== targetClassIds.length) {
      return res.status(400).json({
        success: false,
        message: "A target class was selected more than once.",
      });
    }

    const validItems = items.every(
      (item: any) =>
        typeof item.title === "string" &&
        item.title.trim().length > 0 &&
        item.title.trim().length <= 120 &&
        Number.isSafeInteger(item.amount) &&
        item.amount >= 0 &&
        (item.required === undefined || typeof item.required === "boolean"),
    );

    if (!validItems) {
      return res.status(400).json({
        success: false,
        message:
          "Every fee item needs a title and a valid whole-number amount in kobo.",
      });
    }

    const selectedClasses = await Class.find({
      _id: { $in: uniqueClassIds },
      schoolId: currentSchoolId,
      isActive: true,
    }).select("_id name level");

    if (selectedClasses.length !== uniqueClassIds.length) {
      return res.status(400).json({
        success: false,
        message:
          "One or more selected classes are inactive or do not belong to this school.",
      });
    }

    const mismatchedClasses = selectedClasses.filter(
      (selectedClass) =>
        selectedClass.level.trim().toLowerCase() !== cleanLevel.toLowerCase(),
    );

    if (mismatchedClasses.length > 0) {
      return res.status(400).json({
        success: false,
        message:
          "All target classes must belong to the selected academic level.",
        invalidClasses: mismatchedClasses.map((item) => item.name),
      });
    }

    // Prevent multiple active fee structures from charging
    // the same class for the same academic session and term.
    const overlappingStructure = await FeeStructure.findOne({
      schoolId: currentSchoolId,
      isActive: true,
      academicSession: cleanSession,
      term: cleanTerm,
      targetClassIds: {
        $in: uniqueClassIds.map((id) => objectId(id)),
      },
    }).select("name feeCategory targetClassIds");

    if (overlappingStructure) {
      const existingClassIds = new Set(
        overlappingStructure.targetClassIds.map((id: any) => String(id)),
      );

      const conflictingClasses = selectedClasses
        .filter((item) => existingClassIds.has(String(item._id)))
        .map((item) => item.name);

      return res.status(409).json({
        success: false,
        message:
          "An active fee structure already exists for one or more selected classes in this academic session and term.",
        conflict: {
          existingFeeStructure: overlappingStructure.name,
          existingCategory: overlappingStructure.feeCategory,
          classes: conflictingClasses,
          academicSession: cleanSession,
          term: cleanTerm,
        },
      });
    }

    const normalizedItems = items.map((item: any) => ({
      title: item.title.trim(),
      amount: item.amount,
      required: item.required !== false,
    }));

    const record = await FeeStructure.create({
      schoolId: currentSchoolId,
      name: cleanName,
      level: cleanLevel,
      feeCategory: cleanCategory,
      targetClassIds: uniqueClassIds,
      academicSession: cleanSession,
      term: cleanTerm,
      items: normalizedItems,
      allowInstallments: allowInstallments === true,
    });

    console.log(
      "SAVED FEE:",
      record.name,
      record.feeCategory,
      record.targetClassIds.length,
    );
    return res.status(201).json({
      success: true,
      message: "Fee structure created successfully.",
      data: record,
    });
  } catch (error: any) {
    console.error("Create fee structure error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create fee structure.",
    });
  }
};

export const getFeeStructures = async (_req: Request, res: Response) => {
  try {
    const records = await FeeStructure.find({
      schoolId: schoolId(res),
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
