import mongoose from "mongoose";
import {
  DEMO_COURSE_TYPES,
  DEMO_EMAIL_STATUSES,
  DEMO_REQUEST_STATUSES,
  DEMO_SOURCE_PAGE_TYPES,
  DEMO_TIME_SLOT_KEYS,
  MIN_DEMO_TIME_SLOTS,
} from "../util/demoRequest.js";

// A "free demo" lead submitted by a (possibly anonymous) student from an
// educator profile or a live course details page. Educator/course context is
// resolved and snapshotted on the server at submission time.
const demoRequestSchema = new mongoose.Schema(
  {
    // Human-friendly unique reference shown to admins (e.g. "DR-MI3K2Q-7F4A").
    referenceId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    studentName: {
      type: String,
      required: [true, "Student name is required"],
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    // Normalised E.164 format, e.g. "+919876543210".
    whatsappNumber: {
      type: String,
      required: [true, "WhatsApp number is required"],
      trim: true,
      match: [/^\+[1-9]\d{7,14}$/, "Invalid WhatsApp number"],
    },
    courseTypePreference: {
      type: String,
      required: true,
      enum: Object.keys(DEMO_COURSE_TYPES),
    },
    preferredTimeSlots: {
      type: [{ type: String, enum: DEMO_TIME_SLOT_KEYS }],
      validate: {
        validator: (slots) =>
          Array.isArray(slots) &&
          new Set(slots).size === slots.length &&
          slots.length >= MIN_DEMO_TIME_SLOTS,
        message: `Select at least ${MIN_DEMO_TIME_SLOTS} unique time slots`,
      },
    },
    examCategory: {
      type: String,
      trim: true,
      default: null,
    },
    // Snapshot of the educator/course context resolved on the server.
    educatorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Educator",
      required: true,
    },
    educatorName: { type: String, trim: true, required: true },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      default: null,
    },
    courseName: { type: String, trim: true, default: null },
    courseType: {
      type: String,
      enum: ["one-to-one", "one-to-all"],
      default: null,
    },
    subjects: { type: [String], default: [] },
    availableExamCategories: { type: [String], default: [] },
    sourcePageType: {
      type: String,
      required: true,
      enum: Object.keys(DEMO_SOURCE_PAGE_TYPES),
    },
    sourcePageUrl: { type: String, trim: true, maxlength: 500 },
    status: {
      type: String,
      enum: DEMO_REQUEST_STATUSES,
      default: "pending",
    },
    statusUpdatedAt: { type: Date, default: null },
    emailNotification: {
      status: { type: String, enum: DEMO_EMAIL_STATUSES, default: "pending" },
      attempts: { type: Number, default: 0 },
      lastAttemptAt: { type: Date, default: null },
      sentAt: { type: Date, default: null },
      providerMessageId: { type: String, default: null },
      error: { type: String, default: null, maxlength: 500 },
    },
    // Blocks identical submissions (same number + educator + course + course
    // type) on the same IST calendar day. Never exposed in API responses.
    dedupeKey: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },
  },
  { timestamps: true }
);

demoRequestSchema.index({ status: 1, createdAt: -1 });
demoRequestSchema.index({ createdAt: -1 });
demoRequestSchema.index({ educatorId: 1, createdAt: -1 });
demoRequestSchema.index({ "emailNotification.status": 1 });

const DemoRequest = mongoose.model("DemoRequest", demoRequestSchema);

export default DemoRequest;
