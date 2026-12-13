import { Request, Response } from "express";
import mongoose from "mongoose";

import AcademicSession from "../models/AcademicSession";
import AcademicTerm from "../models/AcademicTerm";
import Subject from "../models/Subject";
import ClassSubject from "../models/ClassSubject";
import Class from "../models/Class";
import User from "../models/User";

const schoolId = (res: Response) => res.locals.schoolId;

const validId = (id: string) => mongoose.Types.ObjectId.isValid(id);

const validDates = (startDate: string, endDate: string) => {
  const start = new Date(startDate);
  const end = new Date(endDate);

  return (
    !Number.isNaN(start.getTime()) &&
    !Number.isNaN(end.getTime()) &&
    start < end
  );
};

// ACADEMIC SESSIONS

export const createAcademicSession = async (req: Request, res: Response) => {
  try {
    const { name, startDate, endDate } = req.body;

    if (
      !name?.trim() ||
      !startDate ||
      !endDate ||
      !validDates(startDate, endDate)
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide a session name and valid start and end dates.",
      });
    }

    const record = await AcademicSession.create({
      schoolId: schoolId(res),
      name: name.trim(),
      startDate,
      endDate,
    });

    return res.status(201).json({ success: true, data: record });
  } catch (error: any) {
    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "This academic session already exists or conflicts with the current session."
          : "Unable to create academic session.",
    });
  }
};

export const getAcademicSessions = async (_req: Request, res: Response) => {
  const records = await AcademicSession.find({
    schoolId: schoolId(res),
  }).sort({ startDate: -1 });

  return res.json({ success: true, data: records });
};

export const setCurrentAcademicSession = async (
  req: Request,
  res: Response,
) => {
  try {
    const sessionId = String(req.params.sessionId);

    if (!validId(sessionId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid academic session ID.",
      });
    }

    const session = await AcademicSession.findOne({
      _id: sessionId,
      schoolId: schoolId(res),
      isActive: true,
    });

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Academic session not found.",
      });
    }

    await AcademicSession.updateMany(
      { schoolId: schoolId(res), isCurrent: true },
      { $set: { isCurrent: false } },
    );

    session.isCurrent = true;
    await session.save();

    return res.json({
      success: true,
      message: "Current academic session updated.",
      data: session,
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      message: "Unable to set current academic session.",
    });
  }
};

// ACADEMIC TERMS

export const createAcademicTerm = async (req: Request, res: Response) => {
  try {
    const { academicSessionId, name, startDate, endDate } = req.body;

    if (
      !validId(academicSessionId || "") ||
      !name?.trim() ||
      !startDate ||
      !endDate ||
      !validDates(startDate, endDate)
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide a valid session, term name and date range.",
      });
    }

    const session = await AcademicSession.findOne({
      _id: academicSessionId,
      schoolId: schoolId(res),
      isActive: true,
    });

    if (!session) {
      return res.status(400).json({
        success: false,
        message: "Academic session does not belong to this school.",
      });
    }

    const record = await AcademicTerm.create({
      schoolId: schoolId(res),
      academicSessionId,
      name: name.trim(),
      startDate,
      endDate,
    });

    return res.status(201).json({ success: true, data: record });
  } catch (error: any) {
    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "This term already exists or conflicts with the current term."
          : "Unable to create academic term.",
    });
  }
};

export const getAcademicTerms = async (req: Request, res: Response) => {
  const filter: Record<string, any> = {
    schoolId: schoolId(res),
  };

  if (req.query.academicSessionId) {
    const sessionId = String(req.query.academicSessionId);

    if (!validId(sessionId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid academic session ID.",
      });
    }

    filter.academicSessionId = sessionId;
  }

  const records = await AcademicTerm.find(filter)
    .populate("academicSessionId", "name startDate endDate")
    .sort({ startDate: 1 });

  return res.json({ success: true, data: records });
};

export const setCurrentAcademicTerm = async (req: Request, res: Response) => {
  try {
    const termId = String(req.params.termId);

    if (!validId(termId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid term ID.",
      });
    }

    const term = await AcademicTerm.findOne({
      _id: termId,
      schoolId: schoolId(res),
      isActive: true,
    });

    if (!term) {
      return res.status(404).json({
        success: false,
        message: "Academic term not found.",
      });
    }

    await AcademicTerm.updateMany(
      {
        schoolId: schoolId(res),
        academicSessionId: term.academicSessionId,
        isCurrent: true,
      },
      { $set: { isCurrent: false } },
    );

    term.isCurrent = true;
    await term.save();

    return res.json({
      success: true,
      message: "Current academic term updated.",
      data: term,
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to set current academic term.",
    });
  }
};

// SUBJECTS

export const createSubject = async (req: Request, res: Response) => {
  try {
    const { name, code, category } = req.body;

    if (!name?.trim() || !code?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Subject name and code are required.",
      });
    }

    if (category && !["core", "elective", "other"].includes(category)) {
      return res.status(400).json({
        success: false,
        message: "Invalid subject category.",
      });
    }

    const record = await Subject.create({
      schoolId: schoolId(res),
      name: name.trim(),
      code: code.trim().toUpperCase(),
      category: category || "core",
    });

    return res.status(201).json({ success: true, data: record });
  } catch (error: any) {
    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "A subject with this code already exists."
          : "Unable to create subject.",
    });
  }
};

export const getSubjects = async (_req: Request, res: Response) => {
  const records = await Subject.find({
    schoolId: schoolId(res),
    isActive: true,
  }).sort({ name: 1 });

  return res.json({ success: true, data: records });
};

// CLASS-SUBJECT ASSIGNMENTS

export const assignSubjectToClass = async (req: Request, res: Response) => {
  try {
    const { classId, subjectId, academicSessionId, teacherId } = req.body;

    if (
      !validId(classId || "") ||
      !validId(subjectId || "") ||
      !validId(academicSessionId || "") ||
      (teacherId && !validId(teacherId))
    ) {
      return res.status(400).json({
        success: false,
        message: "One or more supplied IDs are invalid.",
      });
    }

    const currentSchool = schoolId(res);

    const [selectedClass, subject, session] = await Promise.all([
      Class.findOne({
        _id: classId,
        schoolId: currentSchool,
        isActive: true,
      }),
      Subject.findOne({
        _id: subjectId,
        schoolId: currentSchool,
        isActive: true,
      }),
      AcademicSession.findOne({
        _id: academicSessionId,
        schoolId: currentSchool,
        isActive: true,
      }),
    ]);

    if (!selectedClass || !subject || !session) {
      return res.status(400).json({
        success: false,
        message:
          "Class, subject and session must belong to this school and be active.",
      });
    }

    if (teacherId) {
      const teacher = await User.findOne({
        _id: teacherId,
        schoolIds: currentSchool,
        role: "teacher",
        isActive: true,
      });

      if (!teacher) {
        return res.status(400).json({
          success: false,
          message:
            "Selected teacher is not active or does not belong to this school.",
        });
      }
    }

    const record = await ClassSubject.create({
      schoolId: currentSchool,
      classId,
      subjectId,
      academicSessionId,
      teacherId: teacherId || undefined,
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
          ? "This subject is already assigned to this class for this session."
          : "Unable to assign subject to class.",
    });
  }
};

export const getClassSubjectAssignments = async (
  req: Request,
  res: Response,
) => {
  const filter: Record<string, any> = {
    schoolId: schoolId(res),
    isActive: true,
  };

  if (req.query.classId) {
    const classId = String(req.query.classId);

    if (!validId(classId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid class ID.",
      });
    }

    filter.classId = classId;
  }

  if (req.query.academicSessionId) {
    const sessionId = String(req.query.academicSessionId);

    if (!validId(sessionId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid academic session ID.",
      });
    }

    filter.academicSessionId = sessionId;
  }

  const records = await ClassSubject.find(filter)
    .populate("classId", "name level arm")
    .populate("subjectId", "name code category")
    .populate("academicSessionId", "name")
    .populate("teacherId", "name email")
    .sort({ createdAt: -1 });

  return res.json({ success: true, data: records });
};
