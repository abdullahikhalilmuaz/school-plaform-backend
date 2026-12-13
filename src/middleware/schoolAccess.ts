
import { Request, Response, NextFunction } from "express";
import mongoose from "mongoose";

export const requireSchoolAccess = (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const user = res.locals.user;
  const schoolId = req.headers["x-school-id"];

  if (!schoolId || typeof schoolId !== "string") {
    return res.status(400).json({
      success: false,
      message: "School selection is required.",
    });
  }

  if (!mongoose.Types.ObjectId.isValid(schoolId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid school selection.",
    });
  }

  const hasAccess = user.schoolIds.some(
    (id: mongoose.Types.ObjectId) => id.toString() === schoolId
  );

  if (!hasAccess) {
    return res.status(403).json({
      success: false,
      message: "You do not have access to this school.",
    });
  }

  res.locals.schoolId = schoolId;
  next();
};
