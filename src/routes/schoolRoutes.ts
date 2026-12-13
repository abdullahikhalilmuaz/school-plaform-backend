
import { Router } from "express";
import { getMySchools } from "../controllers/schoolController";
import { protect } from "../middleware/auth";

const router = Router();

router.get("/my-schools", protect, getMySchools);

export default router;
