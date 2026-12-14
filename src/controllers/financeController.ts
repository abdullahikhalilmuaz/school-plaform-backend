import { Request, Response } from "express";
import mongoose from "mongoose";

import StudentInvoice from "../models/StudentInvoice";
import FeeStructure from "../models/FeeStructure";
import Student from "../models/Student";
import Class from "../models/Class";
import SchoolFinancePolicy from "../models/SchoolFinancePolicy";

import { getFeeCategory, normalizeFeeCategory } from "../utils/feeCategory";

const schoolId = (res: Response) => res.locals.schoolId;
const currentUser = (res: Response) => res.locals.user;

const validId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// GENERATE INVOICES
export const generateInvoices = async (req: Request, res: Response) => {
  try {
    const { feeStructureId, classId, studentId, dueDate, notes } = req.body;
    const activeSchoolId = schoolId(res);
    const fail = (status: number, message: string) =>
      res.status(status).json({ success: false, message });

    if (!feeStructureId || !validId(String(feeStructureId))) {
      return fail(400, "A valid fee structure is required.");
    }
    if ((!classId && !studentId) || (classId && studentId)) {
      return fail(400, "Select either a class or an individual student.");
    }
    if (!validId(String(classId || studentId))) {
      return fail(400, "Invalid class or student selection.");
    }

    const parsedDueDate = dueDate ? new Date(dueDate) : undefined;
    if (parsedDueDate && Number.isNaN(parsedDueDate.getTime())) {
      return fail(400, "Invalid invoice due date.");
    }

    const feeStructure = await FeeStructure.findOne({
      _id: feeStructureId,
      schoolId: activeSchoolId,
      isActive: true,
    });
    if (!feeStructure) return fail(404, "Active fee structure not found.");

    // Saved target classes are the source of truth.
    let targetIds = (feeStructure.targetClassIds || []).map(String);

    // Legacy records only: rebuild from the saved category.
    if (targetIds.length === 0) {
      const category = normalizeFeeCategory(feeStructure.feeCategory);
      const allClasses = await Class.find({
        schoolId: activeSchoolId,
        isActive: true,
      }).select("_id name");

      const matches = category
        ? allClasses.filter(
            (c) => normalizeFeeCategory(getFeeCategory(c.name)) === category,
          )
        : [];

      if (matches.length === 0) {
        return fail(
          400,
          `"${feeStructure.name}" has no target classes. Repair or recreate this fee structure.`,
        );
      }

      targetIds = matches.map((c) => String(c._id));
      await FeeStructure.updateOne(
        { _id: feeStructure._id, schoolId: activeSchoolId },
        { $set: { targetClassIds: matches.map((c) => c._id) } },
      );
    }

    const feeItems = feeStructure.items.map((item) => ({
      title: item.title,
      amount: item.amount,
      required: item.required,
    }));
    const subtotal = feeItems.reduce((total, item) => total + item.amount, 0);

    if (
      feeItems.some((i) => !Number.isSafeInteger(i.amount) || i.amount < 0) ||
      !Number.isSafeInteger(subtotal) ||
      subtotal <= 0
    ) {
      return fail(400, "The fee structure contains invalid amounts.");
    }

    let studentFilter: Record<string, any>;

    if (classId) {
      const selectedClass = await Class.findOne({
        _id: classId,
        schoolId: activeSchoolId,
        isActive: true,
      });
      if (!selectedClass) return fail(404, "Class not found in this school.");
      if (!targetIds.includes(String(selectedClass._id))) {
        return fail(400, "This fee structure is not assigned to that class.");
      }
      studentFilter = { classId: selectedClass._id };
    } else {
      studentFilter = { _id: studentId };
    }

    const students = await Student.find({
      ...studentFilter,
      schoolId: activeSchoolId,
      status: "active",
    });
    if (students.length === 0) return fail(404, "No active students found.");

    if (studentId && !targetIds.includes(String(students[0].classId))) {
      return fail(400, "This fee structure is not for the student's class.");
    }

    const policy = await SchoolFinancePolicy.findOne({
      schoolId: activeSchoolId,
      academicSession: feeStructure.academicSession,
      term: feeStructure.term,
      isActive: true,
    });

    const configured = Number(policy?.holidayDiscountAmount ?? 0);
    const deadline = policy?.holidayPaymentDeadline;
    const eligible = Boolean(
      policy?.holidayDiscountEnabled &&
      configured > 0 &&
      deadline &&
      new Date() < deadline,
    );
    const discount = eligible ? Math.min(configured, subtotal) : 0;
    const totalAmount = subtotal - discount;

    const invoices: any[] = [];
    const skipped: any[] = [];
    const skip = (student: any) =>
      skipped.push({
        studentId: student._id,
        admissionNumber: student.admissionNumber,
        reason: "Invoice already exists.",
      });

    for (const student of students) {
      const existing = await StudentInvoice.exists({
        schoolId: activeSchoolId,
        studentId: student._id,
        feeStructureId: feeStructure._id,
      });
      if (existing) {
        skip(student);
        continue;
      }

      try {
        const invoice = await StudentInvoice.create({
          schoolId: activeSchoolId,
          studentId: student._id,
          classId: student.classId,
          feeStructureId: feeStructure._id,
          invoiceNumber: `INV-${new mongoose.Types.ObjectId().toString()}`,
          academicSession: feeStructure.academicSession,
          term: feeStructure.term,
          items: feeItems,
          subtotal,
          discountAmount: discount,
          holidayDiscountAmount: discount,
          holidayDiscountStatus: eligible ? "pending" : "not_eligible",
          holidayDiscountDeadline: eligible ? deadline : undefined,
          familyConcessionAmount: 0,
          totalAmount,
          amountPaid: 0,
          balance: totalAmount,
          reservedAmount: 0,
          dueDate: parsedDueDate,
          status: totalAmount === 0 ? "paid" : "unpaid",
          allowInstallments: feeStructure.allowInstallments,
          notes,
          generatedBy: currentUser(res)._id,
        });
        invoices.push(invoice);
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
        skip(student);
      }
    }

    return res.status(201).json({
      success: true,
      message: `${invoices.length} invoice(s) generated successfully.`,
      data: {
        generated: invoices.length,
        skipped: skipped.length,
        invoices,
        skippedStudents: skipped,
      },
    });
  } catch (error) {
    console.error("Generate invoices error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to generate invoices.",
    });
  }
};

// GET ALL INVOICES
export const getInvoices = async (req: Request, res: Response) => {
  try {
    const {
      status,
      studentId,
      classId,
      search,
      page = "1",
      limit = "20",
    } = req.query;

    const pageNumber = Math.max(1, Number(page) || 1);
    const limitNumber = Math.min(100, Math.max(1, Number(limit) || 20));

    const filter: Record<string, any> = {
      schoolId: schoolId(res),
    };

    if (
      status &&
      ["unpaid", "partially_paid", "paid", "overdue", "cancelled"].includes(
        String(status),
      )
    ) {
      filter.status = String(status);
    }

    if (studentId) {
      if (!validId(String(studentId))) {
        return res.status(400).json({
          success: false,
          message: "Invalid student ID.",
        });
      }
      filter.studentId = studentId;
    }

    if (classId) {
      if (!validId(String(classId))) {
        return res.status(400).json({
          success: false,
          message: "Invalid class ID.",
        });
      }
      filter.classId = classId;
    }

    if (search) {
      const searchValue = String(search).trim();

      if (searchValue) {
        const searchRegex = new RegExp(escapeRegex(searchValue), "i");

        const students = await Student.find({
          schoolId: schoolId(res),
          $or: [
            { admissionNumber: searchRegex },
            { firstName: searchRegex },
            { lastName: searchRegex },
          ],
        }).select("_id");

        filter.studentId = {
          $in: students.map((student) => student._id),
        };
      }
    }

    const [invoices, total] = await Promise.all([
      StudentInvoice.find(filter)
        .populate("studentId", "firstName lastName admissionNumber")
        .populate("classId", "name level arm")
        .populate("feeStructureId", "name")
        .sort({ createdAt: -1 })
        .skip((pageNumber - 1) * limitNumber)
        .limit(limitNumber),

      StudentInvoice.countDocuments(filter),
    ]);

    return res.json({
      success: true,
      data: invoices,
      pagination: {
        total,
        page: pageNumber,
        limit: limitNumber,
        pages: Math.ceil(total / limitNumber),
      },
    });
  } catch (error) {
    console.error("Get invoices error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to retrieve invoices.",
    });
  }
};

// GET SINGLE INVOICE
export const getInvoiceById = async (req: Request, res: Response) => {
  try {
    const invoiceId = String(req.params.invoiceId);

    if (!validId(invoiceId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid invoice ID.",
      });
    }

    const invoice = await StudentInvoice.findOne({
      _id: invoiceId,
      schoolId: schoolId(res),
    })
      .populate("studentId", "firstName lastName admissionNumber guardianIds")
      .populate("classId", "name level arm")
      .populate("feeStructureId", "name");

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found.",
      });
    }

    return res.json({ success: true, data: invoice });
  } catch (error) {
    console.error("Get invoice error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to retrieve invoice.",
    });
  }
};

// GET STUDENT FEE SUMMARY
export const getStudentFeeSummary = async (req: Request, res: Response) => {
  try {
    const studentId = String(req.params.studentId);

    if (!validId(studentId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid student ID.",
      });
    }

    const student = await Student.findOne({
      _id: studentId,
      schoolId: schoolId(res),
    }).select("firstName lastName admissionNumber");

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found.",
      });
    }

    const invoices = await StudentInvoice.find({
      schoolId: schoolId(res),
      studentId,
    }).sort({ createdAt: -1 });

    const summary = invoices.reduce(
      (result, invoice) => {
        if (invoice.status !== "cancelled") {
          result.totalBilled += invoice.totalAmount;
          result.totalPaid += invoice.amountPaid;
          result.totalOutstanding += invoice.balance;
        }
        return result;
      },
      { totalBilled: 0, totalPaid: 0, totalOutstanding: 0 },
    );

    return res.json({
      success: true,
      data: { student, summary, invoices },
    });
  } catch (error) {
    console.error("Student fee summary error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to retrieve student fee summary.",
    });
  }
};
