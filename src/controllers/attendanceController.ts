import { Request, Response } from "express";
import mongoose from "mongoose";

import Attendance, { AttendanceStatus } from "../models/Attendance";
import Class from "../models/Class";
import Student from "../models/Student";

const validStatuses: AttendanceStatus[] = [
  "present",
  "absent",
  "late",
  "excused",
];

const isValidDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};

const getDateRange = (date: string) => {
  const start = new Date(`${date}T00:00:00.000Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);

  return { start, end };
};

const getRouteParam = (value: string | string[]): string => {
  return Array.isArray(value) ? value[0] : value;
};

const canAccessClass = async (classId: string, schoolId: string, user: any) => {
  const selectedClass = await Class.findOne({
    _id: classId,
    schoolId,
    isActive: true,
  });

  if (!selectedClass) {
    return { error: "Class not found.", selectedClass: null };
  }

  if (
    user.role === "teacher" &&
    selectedClass.classTeacher?.toString() !== user._id.toString()
  ) {
    return {
      error: "You can only manage attendance for your assigned classes.",
      selectedClass: null,
    };
  }

  return { error: null, selectedClass };
};

export const getAttendanceClasses = async (_req: Request, res: Response) => {
  try {
    const schoolId = res.locals.schoolId;
    const user = res.locals.user;

    const filter: any = {
      schoolId,
      isActive: true,
    };

    if (user.role === "teacher") {
      filter.classTeacher = user._id;
    }

    const classes = await Class.find(filter)
      .select("name level arm classTeacher")
      .populate("classTeacher", "name email")
      .sort({ level: 1, arm: 1 })
      .lean();

    return res.json({
      success: true,
      data: classes,
    });
  } catch (error) {
    console.error("Get attendance classes error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load attendance classes.",
    });
  }
};

export const getClassAttendance = async (req: Request, res: Response) => {
  try {
    const classId = getRouteParam(req.params.classId);
    const { date } = req.query;
    const schoolId = res.locals.schoolId;
    const user = res.locals.user;

    if (!mongoose.Types.ObjectId.isValid(classId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid class ID.",
      });
    }

    if (!isValidDate(date)) {
      return res.status(400).json({
        success: false,
        message: "A valid date in YYYY-MM-DD format is required.",
      });
    }

    const access = await canAccessClass(classId, schoolId, user);

    if (access.error || !access.selectedClass) {
      return res.status(403).json({
        success: false,
        message: access.error,
      });
    }

    const { start, end } = getDateRange(date);

    const [students, records] = await Promise.all([
      Student.find({
        schoolId,
        classId,
        status: "active",
      })
        .select("admissionNumber firstName middleName lastName gender")
        .sort({ lastName: 1, firstName: 1 })
        .lean(),

      Attendance.find({
        schoolId,
        classId,
        date: { $gte: start, $lt: end },
      }).lean(),
    ]);

    const attendanceMap = new Map(
      records.map((record) => [record.studentId.toString(), record]),
    );

    const register = students.map((student) => {
      const record = attendanceMap.get(student._id.toString());

      return {
        ...student,
        attendance: record
          ? {
              _id: record._id,
              status: record.status,
              remarks: record.remarks || "",
            }
          : null,
      };
    });

    return res.json({
      success: true,
      data: {
        class: access.selectedClass,
        date,
        students: register,
        summary: {
          total: register.length,
          marked: records.length,
          unmarked: Math.max(register.length - records.length, 0),
          present: records.filter((r) => r.status === "present").length,
          absent: records.filter((r) => r.status === "absent").length,
          late: records.filter((r) => r.status === "late").length,
          excused: records.filter((r) => r.status === "excused").length,
        },
      },
    });
  } catch (error) {
    console.error("Get class attendance error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load class attendance.",
    });
  }
};

export const saveClassAttendance = async (req: Request, res: Response) => {
  try {
    const classId = getRouteParam(req.params.classId);
    const { date, attendance } = req.body;
    const schoolId = res.locals.schoolId;
    const user = res.locals.user;

    if (!mongoose.Types.ObjectId.isValid(classId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid class ID.",
      });
    }

    if (!isValidDate(date)) {
      return res.status(400).json({
        success: false,
        message: "A valid date in YYYY-MM-DD format is required.",
      });
    }

    if (!Array.isArray(attendance) || attendance.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Provide at least one attendance record.",
      });
    }

    if (attendance.length > 500) {
      return res.status(400).json({
        success: false,
        message: "A maximum of 500 records can be submitted at once.",
      });
    }

    const access = await canAccessClass(classId, schoolId, user);

    if (access.error || !access.selectedClass) {
      return res.status(403).json({
        success: false,
        message: access.error,
      });
    }

    const seenStudents = new Set<string>();

    for (const item of attendance) {
      if (
        !item ||
        typeof item.studentId !== "string" ||
        !mongoose.Types.ObjectId.isValid(item.studentId) ||
        !validStatuses.includes(item.status)
      ) {
        return res.status(400).json({
          success: false,
          message: "One or more attendance records are invalid.",
        });
      }

      if (seenStudents.has(item.studentId)) {
        return res.status(400).json({
          success: false,
          message: "Duplicate student records were submitted.",
        });
      }

      seenStudents.add(item.studentId);

      if (
        item.remarks !== undefined &&
        (typeof item.remarks !== "string" || item.remarks.length > 300)
      ) {
        return res.status(400).json({
          success: false,
          message: "Remarks must be text and cannot exceed 300 characters.",
        });
      }
    }

    const studentIds = attendance.map(
      (item: any) => new mongoose.Types.ObjectId(item.studentId),
    );

    const validStudents = await Student.find({
      _id: { $in: studentIds },
      schoolId,
      classId,
      status: "active",
    }).select("_id");

    if (validStudents.length !== attendance.length) {
      return res.status(400).json({
        success: false,
        message: "Some students are invalid or do not belong to this class.",
      });
    }

    const { start } = getDateRange(date);

    const operations = attendance.map((item: any) => ({
      updateOne: {
        filter: {
          schoolId: new mongoose.Types.ObjectId(schoolId),
          classId: new mongoose.Types.ObjectId(classId),
          studentId: new mongoose.Types.ObjectId(item.studentId),
          date: start,
        },
        update: {
          $set: {
            status: item.status,
            remarks: (item.remarks || "").trim(),
            markedBy: user._id,
          },
        },
        upsert: true,
      },
    }));

    await Attendance.bulkWrite(operations, { ordered: true });

    const savedRecords = await Attendance.find({
      schoolId,
      classId,
      date: start,
    })
      .populate("markedBy", "name")
      .lean();

    return res.json({
      success: true,
      message: "Attendance saved successfully.",
      data: savedRecords,
    });
  } catch (error) {
    console.error("Save class attendance error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to save attendance.",
    });
  }
};

export const getStudentAttendanceHistory = async (
  req: Request,
  res: Response,
) => {
  try {
    const studentId = getRouteParam(req.params.studentId);
    const schoolId = res.locals.schoolId;
    const user = res.locals.user;

    if (!mongoose.Types.ObjectId.isValid(studentId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid student ID.",
      });
    }

    const student = await Student.findOne({
      _id: studentId,
      schoolId,
    }).select("admissionNumber firstName middleName lastName classId");

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found.",
      });
    }

    if (user.role === "teacher") {
      const assignedClass = await Class.findOne({
        _id: student.classId,
        schoolId,
        classTeacher: user._id,
      });

      if (!assignedClass) {
        return res.status(403).json({
          success: false,
          message: "You cannot view this student's attendance.",
        });
      }
    }

    const records = await Attendance.find({
      schoolId,
      studentId,
    })
      .sort({ date: -1 })
      .limit(365)
      .populate("markedBy", "name")
      .lean();

    const totals = {
      total: records.length,
      present: records.filter((r) => r.status === "present").length,
      absent: records.filter((r) => r.status === "absent").length,
      late: records.filter((r) => r.status === "late").length,
      excused: records.filter((r) => r.status === "excused").length,
    };

    return res.json({
      success: true,
      data: {
        student,
        summary: {
          ...totals,
          attendanceRate:
            totals.total > 0
              ? Number(
                  (
                    ((totals.present + totals.late) / totals.total) *
                    100
                  ).toFixed(1),
                )
              : 0,
        },
        records,
      },
    });
  } catch (error) {
    console.error("Student attendance history error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load student attendance history.",
    });
  }
};

export const getAttendanceSummary = async (req: Request, res: Response) => {
  try {
    const { classId, month } = req.query;
    const schoolId = res.locals.schoolId;
    const user = res.locals.user;

    if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json({
        success: false,
        message: "A valid month in YYYY-MM format is required.",
      });
    }

    const start = new Date(`${month}-01T00:00:00.000Z`);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);

    const filter: any = {
      schoolId: new mongoose.Types.ObjectId(schoolId),
      date: { $gte: start, $lt: end },
    };

    if (classId !== undefined) {
      if (
        typeof classId !== "string" ||
        !mongoose.Types.ObjectId.isValid(classId)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid class ID.",
        });
      }

      const access = await canAccessClass(classId, schoolId, user);

      if (access.error) {
        return res.status(403).json({
          success: false,
          message: access.error,
        });
      }

      filter.classId = new mongoose.Types.ObjectId(classId);
    } else if (user.role === "teacher") {
      const assignedClasses = await Class.find({
        schoolId,
        classTeacher: user._id,
        isActive: true,
      }).select("_id");

      filter.classId = { $in: assignedClasses.map((item) => item._id) };
    }

    const summary = await Attendance.aggregate([
      { $match: filter },
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
        },
      },
    ]);

    const totals = {
      present: 0,
      absent: 0,
      late: 0,
      excused: 0,
    };

    for (const item of summary) {
      totals[item._id as AttendanceStatus] = item.count;
    }

    const total = Object.values(totals).reduce((sum, count) => sum + count, 0);

    return res.json({
      success: true,
      data: {
        month,
        total,
        ...totals,
        attendanceRate:
          total > 0
            ? Number(
                (((totals.present + totals.late) / total) * 100).toFixed(1),
              )
            : 0,
      },
    });
  } catch (error) {
    console.error("Attendance summary error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load attendance summary.",
    });
  }
};
