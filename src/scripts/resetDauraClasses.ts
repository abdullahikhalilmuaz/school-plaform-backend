
import mongoose from "mongoose";
import dotenv from "dotenv";

import connectDatabase from "../config/database";

import School from "../models/School";
import Class from "../models/Class";
import Student from "../models/Student";
import Attendance from "../models/Attendance";
import ClassSubject from "../models/ClassSubject";
import StudentInvoice from "../models/StudentInvoice";
import Payment from "../models/Payment";

dotenv.config();

const OFFICIAL_CLASSES = [
  // Secondary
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

  // Nursery
  { name: "Smart A1", level: "Nursery", arm: "Smart A1" },
  { name: "Smart 1B", level: "Nursery", arm: "Smart 1B" },
  { name: "Smart 2A", level: "Nursery", arm: "Smart 2A" },
  { name: "Smart 2B", level: "Nursery", arm: "Smart 2B" },
  { name: "Smart 2C", level: "Nursery", arm: "Smart 2C" },

  // Primary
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

async function resetDauraClasses() {
  await connectDatabase();

  const school = await School.findOne({
    $or: [
      { slug: "daura-great-achievers" },
      { code: "DAURA" },
    ],
  });

  if (!school) {
    throw new Error("Daura school was not found. Nothing was changed.");
  }

  const schoolId = school._id;

  console.log(`Starting class reset for: ${school.name}`);

  const existingClasses = await Class.find({ schoolId })
  .select("name level arm isActive")
  .lean();

console.table(existingClasses);

  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      // Only target the known incorrect demo class.
      const demoClasses = await Class.find({
        schoolId,
        $or: [
          { name: "JSS 1 (JSS 1 A)" },
          { name: "JSS 1", arm: "JSS 1 A" },
        ],
      }).session(session);

      const demoClassIds = demoClasses.map((item) => item._id);

      if (demoClassIds.length > 0) {
        console.log(`Found ${demoClassIds.length} incorrect demo class(es).`);

        const invoices = await StudentInvoice.find({
          schoolId,
          classId: { $in: demoClassIds },
        })
          .select("_id")
          .session(session);

        const invoiceIds = invoices.map((invoice) => invoice._id);

        const paymentsDeleted = await Payment.deleteMany({
          schoolId,
          invoiceId: { $in: invoiceIds },
        }).session(session);

        const invoicesDeleted = await StudentInvoice.deleteMany({
          schoolId,
          _id: { $in: invoiceIds },
        }).session(session);

        const attendanceDeleted = await Attendance.deleteMany({
          schoolId,
          classId: { $in: demoClassIds },
        }).session(session);

        const assignmentsDeleted = await ClassSubject.deleteMany({
          schoolId,
          classId: { $in: demoClassIds },
        }).session(session);

        const studentsDeleted = await Student.deleteMany({
          schoolId,
          classId: { $in: demoClassIds },
        }).session(session);

        const classesDeleted = await Class.deleteMany({
          schoolId,
          _id: { $in: demoClassIds },
        }).session(session);

        console.log("Demo cleanup completed:");
        console.log(`Payments deleted: ${paymentsDeleted.deletedCount}`);
        console.log(`Invoices deleted: ${invoicesDeleted.deletedCount}`);
        console.log(`Attendance records deleted: ${attendanceDeleted.deletedCount}`);
        console.log(`Class-subject assignments deleted: ${assignmentsDeleted.deletedCount}`);
        console.log(`Students deleted: ${studentsDeleted.deletedCount}`);
        console.log(`Classes deleted: ${classesDeleted.deletedCount}`);
      } else {
        console.log("Incorrect demo class not found. Skipping cleanup.");
      }

      // Create missing official classes without duplicating existing ones.
      let created = 0;
      let alreadyExisting = 0;

      for (const officialClass of OFFICIAL_CLASSES) {
        const result = await Class.updateOne(
          {
            schoolId,
            level: officialClass.level,
            arm: officialClass.arm,
          },
          {
            $set: {
              name: officialClass.name,
              isActive: true,
            },
            $setOnInsert: {
              schoolId,
              level: officialClass.level,
              arm: officialClass.arm,
              capacity: 40,
            },
          },
          {
            upsert: true,
            session,
          },
        );

        if (result.upsertedCount > 0) {
          created++;
        } else {
          alreadyExisting++;
        }
      }

      const finalCount = await Class.countDocuments({
        schoolId,
        isActive: true,
      }).session(session);

      console.log("Official class setup completed:");
      console.log(`Official classes defined: ${OFFICIAL_CLASSES.length}`);
      console.log(`New classes created: ${created}`);
      console.log(`Existing official classes updated: ${alreadyExisting}`);
      console.log(`Total active Daura classes: ${finalCount}`);
    });

    console.log("SUCCESS: Daura class reset completed.");
  } finally {
    await session.endSession();
    await mongoose.disconnect();
  }
}

resetDauraClasses().catch(async (error) => {
  console.error("Class reset failed:", error);
  await mongoose.disconnect();
  process.exit(1);
});
