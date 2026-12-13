
import { Request, Response } from "express";
import School from "../models/School";

export const getMySchools = async (_req: Request, res: Response) => {
  try {
    const user = res.locals.user;

    const schools = await School.find({
      _id: { $in: user.schoolIds },
      organizationId: user.organizationId,
      isActive: true,
    }).select("name slug code logo primaryColor");

    return res.json({
      success: true,
      data: schools,
    });
  } catch (error) {
    console.error("School listing error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve schools.",
    });
  }
};
