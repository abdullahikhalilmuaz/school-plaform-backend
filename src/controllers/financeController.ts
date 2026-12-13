import { Request, Response } from "express";
import mongoose from "mongoose";

import StudentInvoice from "../models/StudentInvoice";
import FeeStructure from "../models/FeeStructure";
import Student from "../models/Student";
import Class from "../models/Class";
import SchoolFinancePolicy from "../models/SchoolFinancePolicy";
import FamilyConcession from "../models/FamilyConcession";
import { getFeeCategory } from "../utils/feeCategory";

const schoolId = (res: Response) => res.locals.schoolId;
const currentUser = (res: Response) => res.locals.user;

const validId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const createInvoiceNumber = () => {
  const timestamp = Date.now().toString();
  const random = Math.floor(1000 + Math.random() * 9000);

  return `INV-${timestamp}-${random}`;
};

// GENERATE INVOICES

export const generateInvoices = async (req: Request, res: Response) => {
  try {
    const { feeStructureId, classId, studentId, dueDate, notes } = req.body;

    if (!feeStructureId || !validId(feeStructureId)) {
      return res.status(400).json({
        success: false,
        message: "A valid fee structure is required.",
      });
    }

    if ((!classId && !studentId) || (classId && studentId)) {
      return res.status(400).json({
        success: false,
        message: "Select either a class or an individual student.",
      });
    }

    if (classId && !validId(classId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid class selection.",
      });
    }

    if (studentId && !validId(studentId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid student selection.",
      });
    }

    let parsedDueDate: Date | undefined;

    if (dueDate !== undefined && dueDate !== null && dueDate !== "") {
      parsedDueDate = new Date(dueDate);

      if (Number.isNaN(parsedDueDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid invoice due date.",
        });
      }
    }

    const feeStructure = await FeeStructure.findOne({
      _id: feeStructureId,
      schoolId: schoolId(res),
      isActive: true,
    });

    if (!feeStructure) {
      return res.status(404).json({
        success: false,
        message: "Active fee structure not found.",
      });
    }

    // Legacy fee structures without explicit class targets
    // must not generate new invoices.
    if (
      !feeStructure.feeCategory ||
      !Array.isArray(feeStructure.targetClassIds) ||
      feeStructure.targetClassIds.length === 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          "This fee structure has no configured class targets. Create a new fee structure with the correct target classes before generating invoices.",
      });
    }

    const feeItems = feeStructure.items.map((item) => ({
      title: item.title,
      amount: item.amount,
      required: item.required,
    }));

    const subtotal = feeItems.reduce((total, item) => total + item.amount, 0);

    if (!Number.isSafeInteger(subtotal) || subtotal <= 0) {
      return res.status(400).json({
        success: false,
        message:
          "The fee structure must have a valid amount greater than zero.",
      });
    }

    let students;

    if (classId) {
      const selectedClass = await Class.findOne({
        _id: classId,
        schoolId: schoolId(res),
        isActive: true,
      });

      if (!selectedClass) {
        return res.status(404).json({
          success: false,
          message: "Class not found in this school.",
        });
      }

      // Confirm the selected class is explicitly targeted.
      const classIsTargeted = feeStructure.targetClassIds.some(
        (targetId) => targetId.toString() === selectedClass._id.toString(),
      );

      if (!classIsTargeted) {
        return res.status(400).json({
          success: false,
          message: "This fee structure is not assigned to the selected class.",
        });
      }

      const feeCategory = getFeeCategory(selectedClass.name);

      if (
        !feeCategory ||
        feeCategory !== feeStructure.feeCategory ||
        selectedClass.level.trim().toLowerCase() !==
          feeStructure.level.trim().toLowerCase()
      ) {
        return res.status(400).json({
          success: false,
          message: feeCategory
            ? `This class requires the "${feeCategory}" fee category.`
            : `No fee category is configured for ${selectedClass.name}.`,
        });
      }

      students = await Student.find({
        schoolId: schoolId(res),
        classId: selectedClass._id,
        status: "active",
      });
    } else {
      const student = await Student.findOne({
        _id: studentId,
        schoolId: schoolId(res),
        status: "active",
      });

      if (!student) {
        return res.status(404).json({
          success: false,
          message: "Active student not found in this school.",
        });
      }

      const studentClass = await Class.findOne({
        _id: student.classId,
        schoolId: schoolId(res),
        isActive: true,
      });

      if (!studentClass) {
        return res.status(400).json({
          success: false,
          message: "The student's class could not be found.",
        });
      }

      // The student's actual class must be targeted by this fee structure.
      const classIsTargeted = feeStructure.targetClassIds.some(
        (targetId) => targetId.toString() === studentClass._id.toString(),
      );

      if (!classIsTargeted) {
        return res.status(400).json({
          success: false,
          message: "This fee structure is not assigned to the student's class.",
        });
      }

      const feeCategory = getFeeCategory(studentClass.name);

      if (
        !feeCategory ||
        feeCategory !== feeStructure.feeCategory ||
        studentClass.level.trim().toLowerCase() !==
          feeStructure.level.trim().toLowerCase()
      ) {
        return res.status(400).json({
          success: false,
          message: feeCategory
            ? `This student requires the "${feeCategory}" fee category.`
            : `No fee category is configured for ${studentClass.name}.`,
        });
      }

      students = [student];
    }

    if (!students.length) {
      return res.status(404).json({
        success: false,
        message: "No active students found for invoice generation.",
      });
    }

    const invoices = [];
    const skipped = [];

    for (const student of students) {
      const existing = await StudentInvoice.findOne({
        schoolId: schoolId(res),
        studentId: student._id,
        feeStructureId: feeStructure._id,
      });

      if (existing) {
        skipped.push({
          studentId: student._id,
          admissionNumber: student.admissionNumber,
          reason: "Invoice already exists.",
        });

        continue;
      }

      // Fetch policy and calculate discounts
      const policy = await SchoolFinancePolicy.findOne({
        schoolId: schoolId(res),
        academicSession: feeStructure.academicSession,
        term: feeStructure.term,
        isActive: true,
      });

      const now = new Date();

      let holidayDiscountAmount = 0;
      let holidayDiscountStatus:
        | "not_eligible"
        | "pending"
        | "earned"
        | "expired" = "not_eligible";

      let holidayDiscountDeadline: Date | undefined;

      if (
        policy?.holidayDiscountEnabled &&
        policy.holidayDiscountAmount > 0 &&
        policy.holidayPaymentDeadline &&
        now < policy.holidayPaymentDeadline
      ) {
        holidayDiscountAmount = Math.min(
          policy.holidayDiscountAmount,
          subtotal,
        );

        holidayDiscountDeadline = policy.holidayPaymentDeadline;
        holidayDiscountStatus = "pending";
      }

      let familyConcessionAmount = 0;
      let familyConcessionId: mongoose.Types.ObjectId | undefined;

      if (policy?.familyBenefitEnabled) {
        const approvedConcessions = await FamilyConcession.find({
          schoolId: schoolId(res),
          studentId: student._id,
          academicSession: feeStructure.academicSession,
          term: feeStructure.term,
          status: "approved",
        }).sort({ createdAt: 1 });

        const selectedConcession = approvedConcessions[0];

        if (selectedConcession) {
          familyConcessionAmount = selectedConcession.amount;
          familyConcessionId =
            selectedConcession._id as mongoose.Types.ObjectId;
        }
      }

      const totalDiscount = Math.min(
        subtotal,
        holidayDiscountAmount + familyConcessionAmount,
      );

      const totalAmount = subtotal - totalDiscount;

      const invoice = await StudentInvoice.create({
        schoolId: schoolId(res),
        studentId: student._id,
        classId: student.classId,
        feeStructureId: feeStructure._id,
        invoiceNumber: createInvoiceNumber(),
        academicSession: feeStructure.academicSession,
        term: feeStructure.term,
        items: feeItems,
        subtotal,
        discountAmount: totalDiscount,
        holidayDiscountAmount,
        holidayDiscountStatus,
        holidayDiscountDeadline,
        familyConcessionAmount,
        familyConcessionId,
        totalAmount,
        amountPaid: 0,
        balance: totalAmount,
        dueDate: parsedDueDate,
        status: "unpaid",
        allowInstallments: feeStructure.allowInstallments,
        notes,
        generatedBy: currentUser(res)._id,
      });

      if (familyConcessionId) {
        await FamilyConcession.updateOne(
          {
            _id: familyConcessionId,
            schoolId: schoolId(res),
            status: "approved",
          },
          {
            $set: {
              status: "applied",
              appliedInvoiceId: invoice._id,
            },
          },
        );
      }

      invoices.push(invoice);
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
  } catch (error: any) {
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
      filter.status = status;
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
      const students = await Student.find({
        schoolId: schoolId(res),
        $or: [
          { admissionNumber: { $regex: String(search), $options: "i" } },
          { firstName: { $regex: String(search), $options: "i" } },
          { lastName: { $regex: String(search), $options: "i" } },
        ],
      }).select("_id");

      filter.studentId = {
        $in: students.map((student) => student._id),
      };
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

    return res.json({
      success: true,
      data: invoice,
    });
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
      {
        totalBilled: 0,
        totalPaid: 0,
        totalOutstanding: 0,
      },
    );

    return res.json({
      success: true,
      data: {
        student,
        summary,
        invoices,
      },
    });
  } catch (error) {
    console.error("Student fee summary error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve student fee summary.",
    });
  }
};
