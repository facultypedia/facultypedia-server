import fs from "fs/promises";
import Webinar from "../models/webinar.js";
import Educator from "../models/educator.js";
import { validationResult } from "express-validator";
import notificationService from "../services/notification.service.js";
import { getVimeoStatus, uploadVideoAndResolve } from "../util/vimeo.js";
import { generateUniqueSlug } from "../util/slugHelper.js";
import { escapeRegex } from "../util/regex.js";

// Create a new webinar
export const createWebinar = async (req, res) => {
  try {
    // Check for validation errors
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: "Validation errors",
        errors: errors.array(),
      });
    }

    const {
      title,
      description,
      webinarType,
      timing,
      subject,
      fees,
      duration,
      specialization,
      seatLimit,
      class: classes,
      image,
      educatorID,
      webinarLink,
      assetsLink,
      introVideo,
    } = req.body;

    // Generate unique slug
    const slug = await generateUniqueSlug(Webinar, title);

    // Create new webinar
    const newWebinar = new Webinar({
      title,
      description,
      webinarType,
      timing,
      subject,
      fees,
      duration,
      specialization,
      seatLimit,
      class: classes,
      image,
      educatorID,
      webinarLink,
      assetsLink,
      introVideo,
      slug,
    });

    const savedWebinar = await newWebinar.save();

    // Update educator's webinars array
    try {
      await Educator.findByIdAndUpdate(
        educatorID,
        { $addToSet: { webinars: savedWebinar._id } },
        { new: true }
      );
    } catch (updateError) {
      console.error("Error updating educator's webinars:", updateError);
      // Don't fail webinar creation if educator update fails
    }

    // Notify all followers of the educator
    try {
      await notificationService.notifyFollowers(educatorID, "webinar", {
        _id: savedWebinar._id,
        title: savedWebinar.title,
        slug: savedWebinar.slug,
        timing: savedWebinar.timing,
        scheduledDate: savedWebinar.timing,
        description: savedWebinar.description,
        image: savedWebinar.image,
        webinarType: savedWebinar.webinarType,
        duration: savedWebinar.duration,
        fees: savedWebinar.fees,
        class: savedWebinar.class,
        specialization: savedWebinar.specialization,
      });
    } catch (notificationError) {
      console.error("Error sending notifications:", notificationError);
      // Don't fail the webinar creation if notification fails
    }

    res.status(201).json({
      success: true,
      message: "Webinar created successfully",
      data: savedWebinar,
    });
  } catch (error) {
    console.error("Error creating webinar:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Get all webinars with filtering and pagination
export const getAllWebinars = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      subject,
      specialization,
      class: className,
      webinarType,
      educatorID,
      upcoming,
      search,
    } = req.query;

    // Build filter object
    const filter = { isActive: true };

    if (subject) {
      filter.subject = { $in: Array.isArray(subject) ? subject : [subject] };
    }

    if (specialization) {
      filter.specialization = {
        $in: Array.isArray(specialization) ? specialization : [specialization],
      };
    }

    if (className) {
      filter.class = {
        $in: Array.isArray(className) ? className : [className],
      };
    }

    if (webinarType) {
      filter.webinarType = webinarType;
    }

    // Only show content from active (non-disabled) educators
    if (educatorID) {
      const educatorIsActive =
        typeof educatorID === "string" &&
        /^[0-9a-f]{24}$/.test(educatorID) &&
        Boolean(await Educator.exists({ _id: educatorID, status: "active" }));
      filter.educatorID = educatorIsActive ? educatorID : { $in: [] };
    } else {
      filter.educatorID = {
        $in: await Educator.find({ status: "active" }).distinct("_id"),
      };
    }

    if (upcoming === "true") {
      filter.timing = { $gte: new Date() };
    }

    if (search) {
      filter.$or = [
        { title: { $regex: escapeRegex(search), $options: "i" } },
        { description: { $regex: escapeRegex(search), $options: "i" } },
      ];
    }

    // Calculate pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [webinars, totalWebinars] = await Promise.all([
      // Get webinars with population
      Webinar.find(filter)
        .populate(
          "educatorID",
          "fullName firstName lastName username email profilePicture image"
        )
        .populate("studentEnrolled", "name email")
        .sort({ timing: 1 })
        .skip(skip)
        .limit(parseInt(limit)),

      // Get total count for pagination
      Webinar.countDocuments(filter),
    ]);
    const totalPages = Math.ceil(totalWebinars / parseInt(limit));

    res.status(200).json({
      success: true,
      message: "Webinars retrieved successfully",
      data: {
        webinars,
        pagination: {
          currentPage: parseInt(page),
          totalPages,
          totalWebinars,
          hasNextPage: parseInt(page) < totalPages,
          hasPrevPage: parseInt(page) > 1,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching webinars:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Get webinar by ID
export const getWebinarById = async (req, res) => {
  try {
    const { id } = req.params;

    const webinar = await Webinar.findById(id)
      .populate(
        "educatorID",
        "fullName firstName lastName username email profilePicture image mobileNumber"
      )
      .populate("studentEnrolled", "name email profile");

    if (!webinar) {
      return res.status(404).json({
        success: false,
        message: "Webinar not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Webinar retrieved successfully",
      data: webinar,
    });
  } catch (error) {
    console.error("Error fetching webinar:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Get webinar by slug
export const getWebinarBySlug = async (req, res) => {
  try {
    const { slug } = req.params;

    const webinar = await Webinar.findOne({ slug, isActive: true })
      .populate(
        "educatorID",
        "fullName firstName lastName username email profilePicture image mobileNumber"
      )
      .populate("studentEnrolled", "name email profile");

    if (!webinar) {
      return res.status(404).json({
        success: false,
        message: "Webinar not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Webinar retrieved successfully",
      data: webinar,
    });
  } catch (error) {
    console.error("Error fetching webinar:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Update webinar
export const updateWebinar = async (req, res) => {
  try {
    const { id } = req.params;
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: "Validation errors",
        errors: errors.array(),
      });
    }

    const updateData = { ...req.body };

    // If title is being updated, regenerate slug
    if (updateData.title) {
      updateData.slug = await generateUniqueSlug(Webinar, updateData.title, id);
    }

    const updatedWebinar = await Webinar.findByIdAndUpdate(id, updateData, {
      new: true,
      runValidators: true,
    }).populate(
      "educatorID",
      "fullName firstName lastName username email profilePicture image"
    );

    if (!updatedWebinar) {
      return res.status(404).json({
        success: false,
        message: "Webinar not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Webinar updated successfully",
      data: updatedWebinar,
    });
  } catch (error) {
    console.error("Error updating webinar:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Delete webinar (soft delete)
export const deleteWebinar = async (req, res) => {
  try {
    const { id } = req.params;

    const webinar = await Webinar.findByIdAndDelete(id);

    if (!webinar) {
      return res.status(404).json({
        success: false,
        message: "Webinar not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Webinar deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting webinar:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Enroll student in webinar
export const enrollStudent = async (req, res) => {
  try {
    const { id } = req.params;
    const { studentId } = req.body;

    const webinar = await Webinar.findById(id);

    if (!webinar) {
      return res.status(404).json({
        success: false,
        message: "Webinar not found",
      });
    }

    // Check if webinar is full
    if (webinar.studentEnrolled.length >= webinar.seatLimit) {
      return res.status(400).json({
        success: false,
        message: "Webinar is full",
      });
    }

    // Check if student is already enrolled
    if (webinar.studentEnrolled.includes(studentId)) {
      return res.status(400).json({
        success: false,
        message: "Student is already enrolled",
      });
    }

    // Check if webinar has already started
    if (new Date(webinar.timing) < new Date()) {
      return res.status(400).json({
        success: false,
        message: "Cannot enroll in a webinar that has already started",
      });
    }

    // Add student to enrolled list
    webinar.studentEnrolled.push(studentId);
    await webinar.save();

    res.status(200).json({
      success: true,
      message: "Student enrolled successfully",
      data: {
        enrolledCount: webinar.studentEnrolled.length,
        seatsRemaining: webinar.seatLimit - webinar.studentEnrolled.length,
      },
    });
  } catch (error) {
    console.error("Error enrolling student:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Unenroll student from webinar
export const unenrollStudent = async (req, res) => {
  try {
    const { id } = req.params;
    const { studentId } = req.body;

    const webinar = await Webinar.findById(id);

    if (!webinar) {
      return res.status(404).json({
        success: false,
        message: "Webinar not found",
      });
    }

    // Check if student is enrolled
    const studentIndex = webinar.studentEnrolled.indexOf(studentId);
    if (studentIndex === -1) {
      return res.status(400).json({
        success: false,
        message: "Student is not enrolled in this webinar",
      });
    }

    // Remove student from enrolled list
    webinar.studentEnrolled.splice(studentIndex, 1);
    await webinar.save();

    res.status(200).json({
      success: true,
      message: "Student unenrolled successfully",
      data: {
        enrolledCount: webinar.studentEnrolled.length,
        seatsRemaining: webinar.seatLimit - webinar.studentEnrolled.length,
      },
    });
  } catch (error) {
    console.error("Error unenrolling student:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Get upcoming webinars
export const getUpcomingWebinars = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const upcomingWebinars = await Webinar.findUpcoming()
      .populate("educatorID", "name email")
      .limit(parseInt(limit));

    res.status(200).json({
      success: true,
      message: "Upcoming webinars retrieved successfully",
      data: upcomingWebinars,
    });
  } catch (error) {
    console.error("Error fetching upcoming webinars:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Get webinars by educator
export const getWebinarsByEducator = async (req, res) => {
  try {
    const { educatorId } = req.params;
    const { page = 1, limit = 10 } = req.query;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [webinars, totalWebinars] = await Promise.all([
      Webinar.findByEducator(educatorId)
        .populate("studentEnrolled", "name email")
        .sort({ timing: 1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Webinar.countDocuments({
        educatorID: educatorId,
        isActive: true,
      }),
    ]);

    res.status(200).json({
      success: true,
      message: "Educator webinars retrieved successfully",
      data: {
        webinars,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalWebinars / parseInt(limit)),
          totalWebinars,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching educator webinars:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Bulk create webinars (dev-only)
export const bulkCreateWebinars = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: "Validation errors",
        errors: errors.array(),
      });
    }

    const webinarsInput = Array.isArray(req.body.webinars)
      ? req.body.webinars
      : [];

    const results = [];
    let created = 0;

    for (let index = 0; index < webinarsInput.length; index += 1) {
      const raw = webinarsInput[index] || {};

      try {
        const slug = await generateUniqueSlug(Webinar, raw.title || "");

        const payload = {
          title: raw.title,
          description: raw.description,
          webinarType: raw.webinarType,
          timing: raw.timing,
          subject: raw.subject,
          fees: raw.fees,
          duration: raw.duration,
          specialization: raw.specialization,
          seatLimit: raw.seatLimit,
          class: raw.class,
          image: raw.image,
          educatorID: raw.educatorID,
          webinarLink: raw.webinarLink,
          assetsLink: raw.assetsLink,
          slug,
        };

        const newWebinar = new Webinar(payload);
        const saved = await newWebinar.save();

        try {
          await Educator.findByIdAndUpdate(
            raw.educatorID,
            { $addToSet: { webinars: saved._id } },
            { new: true }
          );
        } catch (updateError) {
          console.error("Bulk webinar: educator update failed", updateError);
        }

        results.push({ index, success: true, data: saved });
        created += 1;
      } catch (error) {
        results.push({
          index,
          success: false,
          error: error?.message || "Failed to create webinar",
        });
      }
    }

    return res.status(201).json({
      success: true,
      total: webinarsInput.length,
      created,
      failed: webinarsInput.length - created,
      results,
    });
  } catch (error) {
    console.error("Error in bulkCreateWebinars:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Upload webinar intro/demo video to Vimeo
export const uploadWebinarIntroVideo = async (req, res) => {
  const cleanup = async () => {
    if (req.file?.path) {
      try {
        await fs.unlink(req.file.path);
      } catch (_) {
        // ignore cleanup errors
      }
    }
  };

  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Video file is required",
      });
    }

    const { id } = req.params;
    const webinar = await Webinar.findById(id).select(
      "title description introVideo introVideoVimeoUri"
    );

    if (!webinar) {
      await cleanup();
      return res.status(404).json({
        success: false,
        message: "Webinar not found",
      });
    }

    const meta = {
      name: `${webinar.title} | Intro`,
      description: webinar.description || undefined,
    };

    const result = await uploadVideoAndResolve(req.file.path, meta);

    webinar.introVideoVimeoUri = result.uri;
    webinar.introVideo = result.embedUrl || result.link || webinar.introVideo;
    await webinar.save();

    res.status(200).json({
      success: true,
      message: "Intro video uploaded to Vimeo",
      data: {
        introVideo: webinar.introVideo,
        vimeoUri: webinar.introVideoVimeoUri,
        status: result.status,
        link: result.link,
        embedUrl: result.embedUrl,
      },
    });
  } catch (error) {
    console.error("Error uploading webinar intro video:", error);
    res.status(500).json({
      success: false,
      message: "Failed to upload intro video",
      error: error.message,
    });
  } finally {
    await cleanup();
  }
};

// Get Vimeo transcode status for a webinar's intro video
export const getWebinarIntroVideoStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const webinar = await Webinar.findById(id).select(
      "title introVideo introVideoVimeoUri"
    );

    if (!webinar) {
      return res.status(404).json({
        success: false,
        message: "Webinar not found",
      });
    }

    if (!webinar.introVideoVimeoUri) {
      return res.status(400).json({
        success: false,
        message: "No Vimeo intro video found for this webinar",
      });
    }

    const statusInfo = await getVimeoStatus(webinar.introVideoVimeoUri);

    if (statusInfo.embedUrl && statusInfo.embedUrl !== webinar.introVideo) {
      webinar.introVideo = statusInfo.embedUrl;
      await webinar.save();
    }

    res.status(200).json({
      success: true,
      data: {
        status: statusInfo.status,
        introVideo: webinar.introVideo,
        vimeoUri: webinar.introVideoVimeoUri,
        link: statusInfo.link,
        embedUrl: statusInfo.embedUrl,
      },
    });
  } catch (error) {
    console.error("Error fetching webinar intro video status:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch intro video status",
      error: error.message,
    });
  }
};
