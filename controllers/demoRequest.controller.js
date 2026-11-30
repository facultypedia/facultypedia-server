import crypto from "crypto";
import mongoose from "mongoose";
import { validationResult } from "express-validator";
import DemoRequest from "../models/demoRequest.js";
import Educator from "../models/educator.js";
import Course from "../models/course.js";
import { sendDemoRequestNotificationEmail } from "../util/email.js";
import {
  DEMO_COURSE_TYPES,
  DEMO_EMAIL_STATUSES,
  DEMO_REQUEST_STATUSES,
  DEMO_SOURCE_PAGE_TYPES,
  buildWhatsappLink,
  escapeRegex,
  formatIstDateTime,
  getDemoNotificationRecipients,
  getIstDayKey,
  getTimeSlotLabel,
  getWebBaseUrl,
  normalizeTimeSlots,
  normalizeWhatsappNumber,
  resolveSourcePageUrl,
} from "../util/demoRequest.js";

const SUCCESS_MESSAGE =
  "Your free demo request has been submitted successfully. Our team will contact you shortly to arrange your demo.";
const DUPLICATE_MESSAGE =
  "We have already received your demo request for this educator today. Our team will contact you shortly.";

const sendValidationError = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return false;
  const list = errors.array();
  res.status(400).json({
    success: false,
    message: list[0]?.msg || "Validation failed",
    errors: list,
  });
  return true;
};

const uniqueStrings = (values) =>
  Array.from(
    new Set((Array.isArray(values) ? values : []).filter(Boolean).map(String))
  );

const capitalize = (value = "") =>
  value ? value.charAt(0).toUpperCase() + value.slice(1) : value;

const resolveEducatorName = (educator) =>
  educator?.fullName ||
  [educator?.firstName, educator?.lastName].filter(Boolean).join(" ").trim() ||
  educator?.username ||
  "Educator";

const generateReferenceId = () =>
  `DR-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString("hex")
    .toUpperCase()}`;

const isDuplicateKeyError = (error, field) =>
  error?.code === 11000 && Boolean(error?.keyPattern?.[field]);

// Display-ready values shared by the email and the CSV export.
const toDisplayDetails = (doc) => ({
  referenceId: doc.referenceId,
  studentName: doc.studentName,
  whatsappNumber: doc.whatsappNumber,
  whatsappLink: buildWhatsappLink(doc.whatsappNumber),
  courseTypeLabel:
    DEMO_COURSE_TYPES[doc.courseTypePreference] || doc.courseTypePreference,
  timeSlots: (doc.preferredTimeSlots || []).map(getTimeSlotLabel),
  educatorName: doc.educatorName,
  courseName: doc.courseName || "",
  subject: (doc.subjects || []).map(capitalize).join(", "),
  examCategory: doc.examCategory || "",
  sourcePageLabel:
    DEMO_SOURCE_PAGE_TYPES[doc.sourcePageType] || doc.sourcePageType,
  sourcePageUrl: doc.sourcePageUrl || "",
  submittedAt: formatIstDateTime(doc.createdAt),
});

/**
 * Sends the admin notification email for a stored demo request and records
 * the delivery outcome. Never throws: the lead stays stored either way.
 */
const deliverNotification = async (doc) => {
  const attemptAt = new Date();
  let update;

  try {
    const result = await sendDemoRequestNotificationEmail({
      to: getDemoNotificationRecipients(),
      details: toDisplayDetails(doc),
    });
    update = {
      "emailNotification.status": "sent",
      "emailNotification.sentAt": attemptAt,
      "emailNotification.providerMessageId": result?.id || null,
      "emailNotification.error": null,
    };
  } catch (error) {
    console.error(
      `[DemoRequest] Notification email failed for ${doc.referenceId}:`,
      error?.message || error
    );
    update = {
      "emailNotification.status": "failed",
      "emailNotification.error": String(error?.message || "Unknown error").slice(0, 500),
    };
  }

  update["emailNotification.lastAttemptAt"] = attemptAt;

  try {
    return await DemoRequest.findByIdAndUpdate(
      doc._id,
      { $set: update, $inc: { "emailNotification.attempts": 1 } },
      { new: true }
    ).lean();
  } catch (error) {
    console.error(
      `[DemoRequest] Could not record email status for ${doc.referenceId}:`,
      error
    );
    return null;
  }
};

// ==================== Public ====================

/**
 * POST /api/demo-requests
 * Public (no login required). Educator/course context is resolved from the
 * submitted IDs on the server — client-supplied names are never trusted.
 */
export const createDemoRequest = async (req, res) => {
  try {
    if (sendValidationError(req, res)) return;

    const {
      studentName,
      whatsappNumber,
      courseTypePreference,
      preferredTimeSlots,
      examCategory,
      educatorId,
      courseId,
      sourcePageUrl,
    } = req.body;

    const educator = await Educator.findOne({ _id: educatorId, status: "active" })
      .select("fullName firstName lastName username slug specialization subject")
      .lean();

    if (!educator) {
      return res
        .status(404)
        .json({ success: false, message: "Educator not found" });
    }

    let course = null;
    if (courseId) {
      course = await Course.findOne({
        _id: courseId,
        isActive: true,
        status: { $ne: "deleted" },
      })
        .select("title slug courseType specialization subject educatorID")
        .lean();

      if (!course) {
        return res
          .status(404)
          .json({ success: false, message: "Course not found" });
      }

      if (String(course.educatorID) !== String(educator._id)) {
        return res.status(400).json({
          success: false,
          message: "The selected course does not belong to this educator",
        });
      }
    }

    // Exam categories: prefer the course's, fall back to the educator's.
    const availableExamCategories = uniqueStrings(
      course?.specialization?.length ? course.specialization : educator.specialization
    );

    let resolvedExamCategory = null;
    if (availableExamCategories.length === 1) {
      [resolvedExamCategory] = availableExamCategories;
    } else if (availableExamCategories.length > 1) {
      if (!examCategory || !availableExamCategories.includes(examCategory)) {
        return res.status(400).json({
          success: false,
          message: "Please select the exam you are preparing for",
        });
      }
      resolvedExamCategory = examCategory;
    }

    const subjects = uniqueStrings(
      course?.subject?.length ? course.subject : educator.subject
    );

    const webBaseUrl = getWebBaseUrl();
    const sourcePageType = course
      ? course.courseType === "one-to-one"
        ? "one-to-one-course"
        : "one-to-all-course"
      : "educator-profile";
    const canonicalUrl = course
      ? `${webBaseUrl}/details/course/${course.slug || course._id}`
      : `${webBaseUrl}/profile/educator/${educator.slug || educator._id}`;

    const normalizedNumber = normalizeWhatsappNumber(whatsappNumber);
    const dedupeKey = [
      normalizedNumber,
      String(educator._id),
      course ? String(course._id) : "profile",
      courseTypePreference,
      getIstDayKey(),
    ].join("|");

    const payload = {
      studentName,
      whatsappNumber: normalizedNumber,
      courseTypePreference,
      preferredTimeSlots: normalizeTimeSlots(preferredTimeSlots),
      examCategory: resolvedExamCategory,
      educatorId: educator._id,
      educatorName: resolveEducatorName(educator),
      courseId: course?._id || null,
      courseName: course?.title || null,
      courseType: course?.courseType || null,
      subjects,
      availableExamCategories,
      sourcePageType,
      sourcePageUrl: resolveSourcePageUrl(sourcePageUrl, canonicalUrl),
      dedupeKey,
    };

    let demoRequest = null;
    for (let attempt = 0; attempt < 3 && !demoRequest; attempt += 1) {
      try {
        demoRequest = await DemoRequest.create({
          ...payload,
          referenceId: generateReferenceId(),
        });
      } catch (error) {
        if (isDuplicateKeyError(error, "dedupeKey")) {
          return res
            .status(409)
            .json({ success: false, code: "DUPLICATE", message: DUPLICATE_MESSAGE });
        }
        if (!isDuplicateKeyError(error, "referenceId")) throw error;
      }
    }

    if (!demoRequest) {
      throw new Error("Could not allocate a unique demo request reference");
    }

    // The lead is already stored; the email is sent in the background and its
    // outcome is recorded on the document, not surfaced to the student.
    void deliverNotification(demoRequest).catch(() => {});

    return res.status(201).json({
      success: true,
      message: SUCCESS_MESSAGE,
      data: { referenceId: demoRequest.referenceId },
    });
  } catch (error) {
    if (error?.name === "ValidationError") {
      return res.status(400).json({ success: false, message: error.message });
    }
    console.error("Error creating demo request:", error);
    return res.status(500).json({
      success: false,
      message: "Could not submit your demo request. Please try again.",
    });
  }
};

// ==================== Admin ====================

const MAX_PAGE_SIZE = 100;
const MAX_EXPORT_ROWS = 10000;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const buildAdminFilter = (query = {}) => {
  const filter = {};
  const { status, courseType, emailStatus, educatorId, search, from, to } = query;

  if (status && DEMO_REQUEST_STATUSES.includes(status)) filter.status = status;
  if (courseType && DEMO_COURSE_TYPES[courseType]) {
    filter.courseTypePreference = courseType;
  }
  if (emailStatus && DEMO_EMAIL_STATUSES.includes(emailStatus)) {
    filter["emailNotification.status"] = emailStatus;
  }
  if (educatorId && mongoose.isValidObjectId(educatorId)) {
    filter.educatorId = educatorId;
  }

  // Date range in IST calendar days (YYYY-MM-DD).
  const createdAt = {};
  if (typeof from === "string" && DATE_ONLY_REGEX.test(from)) {
    createdAt.$gte = new Date(`${from}T00:00:00.000+05:30`);
  }
  if (typeof to === "string" && DATE_ONLY_REGEX.test(to)) {
    createdAt.$lte = new Date(`${to}T23:59:59.999+05:30`);
  }
  if (Object.keys(createdAt).length) filter.createdAt = createdAt;

  const term = typeof search === "string" ? search.trim().slice(0, 100) : "";
  if (term) {
    const regex = new RegExp(escapeRegex(term), "i");
    const digits = term.replace(/\D/g, "");
    filter.$or = [
      { referenceId: regex },
      { studentName: regex },
      { educatorName: regex },
      { courseName: regex },
      { whatsappNumber: regex },
      ...(digits.length >= 4
        ? [{ whatsappNumber: new RegExp(escapeRegex(digits)) }]
        : []),
    ];
  }

  return filter;
};

/**
 * GET /api/admin/demo-requests
 * @query page, limit, status, courseType, emailStatus, educatorId, search, from, to
 */
export const listDemoRequests = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, parseInt(req.query.limit, 10) || 20)
    );
    const filter = buildAdminFilter(req.query);

    const [demoRequests, total] = await Promise.all([
      DemoRequest.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      DemoRequest.countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    return res.status(200).json({
      success: true,
      data: {
        demoRequests,
        pagination: {
          currentPage: page,
          totalPages,
          totalItems: total,
          limit,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
        },
      },
    });
  } catch (error) {
    console.error("Error listing demo requests:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to fetch demo requests" });
  }
};

// Escapes a CSV cell and neutralises spreadsheet formula injection.
const toCsvCell = (value) => {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^\+\d+$/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * GET /api/admin/demo-requests/export
 * Same filters as the list endpoint; returns text/csv.
 */
export const exportDemoRequests = async (req, res) => {
  try {
    const docs = await DemoRequest.find(buildAdminFilter(req.query))
      .sort({ createdAt: -1 })
      .limit(MAX_EXPORT_ROWS)
      .lean();

    const header = [
      "Reference ID",
      "Submitted At (IST)",
      "Student Name",
      "WhatsApp Number",
      "WhatsApp Link",
      "Preferred Course Type",
      "Preferred Time Slots (IST)",
      "Exam Category",
      "Educator Name",
      "Course Name",
      "Subject",
      "Source Page",
      "Source Page URL",
      "Status",
      "Email Status",
    ];

    const lines = docs.map((doc) => {
      const d = toDisplayDetails(doc);
      return [
        d.referenceId,
        d.submittedAt,
        d.studentName,
        d.whatsappNumber,
        d.whatsappLink,
        d.courseTypeLabel,
        d.timeSlots.join("; "),
        d.examCategory,
        d.educatorName,
        d.courseName,
        d.subject,
        d.sourcePageLabel,
        d.sourcePageUrl,
        capitalize(doc.status),
        capitalize(doc.emailNotification?.status || "pending"),
      ]
        .map(toCsvCell)
        .join(",");
    });

    const csv = [header.map(toCsvCell).join(","), ...lines].join("\r\n");
    const fileDate = getIstDayKey();

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="demo-requests-${fileDate}.csv"`
    );
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(csv);
  } catch (error) {
    console.error("Error exporting demo requests:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to export demo requests" });
  }
};

/**
 * PUT /api/admin/demo-requests/:id/status
 * @body { status: "pending" | "contacted" | "scheduled" | "completed" | "cancelled" }
 */
export const updateDemoRequestStatus = async (req, res) => {
  try {
    if (sendValidationError(req, res)) return;

    const demoRequest = await DemoRequest.findByIdAndUpdate(
      req.params.id,
      { $set: { status: req.body.status, statusUpdatedAt: new Date() } },
      { new: true, runValidators: true }
    ).lean();

    if (!demoRequest) {
      return res
        .status(404)
        .json({ success: false, message: "Demo request not found" });
    }

    return res.status(200).json({
      success: true,
      message: "Demo request status updated",
      data: demoRequest,
    });
  } catch (error) {
    console.error("Error updating demo request status:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to update demo request" });
  }
};

/**
 * POST /api/admin/demo-requests/:id/resend-notification
 * Retries the admin notification email (e.g. after a delivery failure).
 */
export const resendDemoRequestNotification = async (req, res) => {
  try {
    if (sendValidationError(req, res)) return;

    const demoRequest = await DemoRequest.findById(req.params.id).lean();
    if (!demoRequest) {
      return res
        .status(404)
        .json({ success: false, message: "Demo request not found" });
    }

    const updated = await deliverNotification(demoRequest);
    const status = updated?.emailNotification?.status;

    return res.status(status === "sent" ? 200 : 502).json({
      success: status === "sent",
      message:
        status === "sent"
          ? "Notification email sent"
          : `Notification email failed: ${updated?.emailNotification?.error || "unknown error"}`,
      data: updated,
    });
  } catch (error) {
    console.error("Error resending demo request notification:", error);
    return res
      .status(500)
      .json({ success: false, message: "Failed to resend notification" });
  }
};
