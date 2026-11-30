import express from "express";
import { rateLimit } from "express-rate-limit";
import { createDemoRequest } from "../controllers/demoRequest.controller.js";
import { createDemoRequestValidation } from "../util/validation.js";

const router = express.Router();

// Lightweight spam protection for the public lead form. Behind a reverse
// proxy, set TRUST_PROXY so this sees the real client IP (see index.js).
const demoRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) =>
    res.status(429).json({
      success: false,
      message:
        "Too many demo requests from this device. Please try again in a few minutes.",
    }),
});

/**
 * @route   POST /api/demo-requests
 * @desc    Submit an "Ask for Free Demo" request (no login required)
 * @access  Public (rate limited)
 * @body    {
 *   studentName: string,
 *   whatsappNumber: string,
 *   courseTypePreference: "pay-per-hour" | "one-to-one" | "one-to-all",
 *   preferredTimeSlots: string[] (min 3 unique, e.g. "08-09"),
 *   educatorId: ObjectId,
 *   courseId?: ObjectId,
 *   examCategory?: string (required when the educator/course has several),
 *   sourcePageUrl?: string,
 *   website?: "" (honeypot)
 * }
 */
router.post("/", demoRequestLimiter, createDemoRequestValidation, createDemoRequest);

export default router;
