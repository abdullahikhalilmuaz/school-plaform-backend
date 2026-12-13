import { Request, Response } from "express";
import mongoose from "mongoose";

import School from "../models/School";
import Class from "../models/Class";
import Student from "../models/Student";
import Attendance from "../models/Attendance";
import ClassSubject from "../models/ClassSubject";
import StudentInvoice from "../models/StudentInvoice";
import Payment from "../models/Payment";

const OFFICIAL_CLASSES = [
  { name: "JSS 1A", level: "Secondary", arm: "JSS 1A" },
  { name: "JSS 1B", level: "Secondary", arm: "JSS 1B" },
  { name: "JSS 2A", level: "Secondary", arm: "JSS 2A" },
  { name: "JSS 2B", level: "Secondary", arm: "JSS 2B" },
  { name: "JSS 3A", level: "Secondary", arm: "JSS 3A" },
  { name: "JSS 3B", level: "Secondary", arm: "JSS 3B" },
  { name: "SS 1 (1st Term Only)", level: "Secondary", arm: "SS 1 (1st Term Only)" },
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

export const resetDauraClasses = async (
  _req: Request,
  res: Response,
) => {
  const school = await School.findOne({
    slug: "daura-great-achievers",
  });

  if (!school) {
    return res.status(404).json({
      success: false,
      message: "Daura school was not found.",
    });
  }

  const session = await mongoose.startSession();

  try {
    let result = {
      removedClasses: 0,
      removedStudents: 0,
      removedAttendance: 0,
      removedClassSubjects: 0,
      removedInvoices: 0,
      removedPayments: 0,
      createdClasses: 0,
    };

    await session.withTransaction(async () => {
      const schoolId = school._id;

      // Remove only the incorrect demo class.
      const demoClasses = await Class.find({
        schoolId,
        name: "JSS 1 (JSS 1 A)",
      }).session(session);

      const demoClassIds = demoClasses.map((item) => item._id);

      if (demoClassIds.length > 0) {
        const invoices = await StudentInvoice.find({
          schoolId,
          classId: { $in: demoClassIds },
        })
          .select("_id")
          .session(session);

        const invoiceIds = invoices.map((invoice) => invoice._id);

        const paymentResult = await Payment.deleteMany({
          schoolId,
          invoiceId: { $in: invoiceIds },
        }).session(session);

        const invoiceResult = await StudentInvoice.deleteMany({
          schoolId,
          classId: { $in: demoClassIds },
        }).session(session);

        const attendanceResult = await Attendance.deleteMany({
          schoolId,
          classId: { $in: demoClassIds },
        }).session(session);

        const classSubjectResult = await ClassSubject.deleteMany({
          schoolId,
          classId: { $in: demoClassIds },
        }).session(session);

        const studentResult = await Student.deleteMany({
          schoolId,
          classId: { $in: demoClassIds },
        }).session(session);

        const classResult = await Class.deleteMany({
          schoolId,
          _id: { $in: demoClassIds },
        }).session(session);

        result.removedPayments = paymentResult.deletedCount || 0;
        result.removedInvoices = invoiceResult.deletedCount || 0;
        result.removedAttendance = attendanceResult.deletedCount || 0;
        result.removedClassSubjects = classSubjectResult.deletedCount || 0;
        result.removedStudents = studentResult.deletedCount || 0;
        result.removedClasses = classResult.deletedCount || 0;
      }

      // Create missing official classes without duplicating existing ones.
      for (const officialClass of OFFICIAL_CLASSES) {
        const existing = await Class.findOne({
          schoolId,
          level: officialClass.level,
          arm: officialClass.arm,
        }).session(session);

        if (existing) {
          if (existing.name !== officialClass.name) {
            existing.name = officialClass.name;
            existing.isActive = true;
            await existing.save({ session });
          }
          continue;
        }

        await Class.create(
          [
            {
              schoolId,
              ...officialClass,
              capacity: 40,
              isActive: true,
            },
          ],
          { session },
        );

        result.createdClasses += 1;
      }
    });

    return res.json({
      success: true,
      message: "Daura classes successfully reset to the official class register.",
      data: {
        ...result,
        officialClassCount: OFFICIAL_CLASSES.length,
      },
    });
  } catch (error) {
    console.error("Daura class reset failed:", error);

    return res.status(500).json({
      success: false,
      message: "Class reset failed. No partial transaction changes were committed.",
    });
  } finally {
    await session.endSession();
  }
};