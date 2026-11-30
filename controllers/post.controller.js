import { validationResult } from "express-validator";
import Post from "../models/post.js";
import Educator from "../models/educator.js";
import notificationService from "../services/notification.service.js";

const handleValidation = (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({
      success: false,
      message: "Validation errors",
      errors: errors.array(),
    });
    return true;
  }
  return false;
};

export const createPost = async (req, res) => {
  try {
    if (handleValidation(req, res)) {
      return;
    }

    const {
      educatorId,
      subjects: incomingSubjects,
      subject,
      specializations: incomingSpecializations,
      specialization,
      title,
      description,
    } = req.body;

    const subjects = Array.isArray(incomingSubjects)
      ? incomingSubjects
      : subject
        ? [subject]
        : [];
    const specializations = Array.isArray(incomingSpecializations)
      ? incomingSpecializations
      : specialization
        ? [specialization]
        : [];

    const normalizedSubjects = subjects.map(
      (item) => item?.toLowerCase?.() ?? item
    );
    const uniqueSubjects = [...new Set(normalizedSubjects)];
    const uniqueSpecializations = [...new Set(specializations)];

    const educator = await Educator.findById(educatorId).select("status").lean();

    if (!educator || educator.status !== "active") {
      return res.status(404).json({
        success: false,
        message: "Educator not found",
      });
    }

    const post = await Post.create({
      educatorId,
      subjects: uniqueSubjects,
      specializations: uniqueSpecializations,
      title,
      description,
    });

    await Educator.findByIdAndUpdate(educatorId, {
      $addToSet: { posts: post._id },
    });

    // Notify all followers of the educator
    try {
      await notificationService.notifyFollowers(educatorId, "post", {
        _id: post._id,
        title: post.title,
        slug: post._id.toString(), // Posts might not have slugs
        description: post.description,
        subjects: post.subjects,
        specializations: post.specializations,
      });
    } catch (notificationError) {
      console.error("Error sending notifications:", notificationError);
      // Don't fail the post creation if notification fails
    }

    res.status(201).json({
      success: true,
      message: "Post created successfully",
      data: post,
    });
  } catch (error) {
    console.error("Error creating post:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const getAllPosts = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      subject,
      specialization,
      educatorId,
      search,
      sortBy = "createdAt",
      sortOrder = "desc",
    } = req.query;

    const filter = {};
    const andConditions = [];

    if (subject) {
      andConditions.push({
        $or: [{ subjects: subject }, { subject }],
      });
    }

    if (specialization) {
      andConditions.push({
        $or: [{ specializations: specialization }, { specialization }],
      });
    }

    // Only show posts from active (non-disabled) educators
    if (educatorId) {
      const educatorIsActive =
        typeof educatorId === "string" &&
        /^[0-9a-f]{24}$/.test(educatorId) &&
        Boolean(await Educator.exists({ _id: educatorId, status: "active" }));
      filter.educatorId = educatorIsActive ? educatorId : { $in: [] };
    } else {
      filter.educatorId = {
        $in: await Educator.find({ status: "active" }).distinct("_id"),
      };
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    if (search) {
      filter.$text = { $search: search };
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const sort = {};
    sort[sortBy] = sortOrder === "asc" ? 1 : -1;

    const [posts, totalPosts] = await Promise.all([
      Post.find(filter)
        .populate("educatorId", "fullName username slug profilePicture")
        .sort(sort)
        .skip(skip)
        .limit(parseInt(limit)),
      Post.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      message: "Posts retrieved successfully",
      data: {
        posts,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalPosts / parseInt(limit)),
          totalPosts,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching posts:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const getPostById = async (req, res) => {
  try {
    const { id } = req.params;
    const post = await Post.findById(id).populate(
      "educatorId",
      "fullName username slug profilePicture"
    );

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Post retrieved successfully",
      data: post,
    });
  } catch (error) {
    console.error("Error fetching post:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const getPostsByEducator = async (req, res) => {
  try {
    const { educatorId } = req.params;
    const { page = 1, limit = 10 } = req.query;

    // Return empty if educator is inactive/disabled
    const educator = await Educator.findById(educatorId).select("status").lean();
    if (!educator || educator.status !== "active") {
      return res.status(200).json({
        success: true,
        message: "Posts retrieved successfully",
        data: { posts: [], pagination: { currentPage: 1, totalPages: 0, totalPosts: 0 } },
      });
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [posts, totalPosts] = await Promise.all([
      Post.find({ educatorId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      Post.countDocuments({ educatorId }),
    ]);

    res.status(200).json({
      success: true,
      message: "Posts retrieved successfully",
      data: {
        posts,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(totalPosts / parseInt(limit)),
          totalPosts,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching educator posts:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const getPostsBySubject = async (req, res) => {
  try {
    const { subject } = req.params;
    const { page = 1, limit = 10 } = req.query;

    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);

    // Only show posts from active (non-disabled) educators
    const activeEducatorIds = await Educator.find({ status: "active" }).distinct("_id");

    const subjectFilter = {
      $and: [
        { $or: [{ subjects: subject }, { subject }] },
        { educatorId: { $in: activeEducatorIds } },
      ],
    };

    const [posts, totalPosts] = await Promise.all([
      Post.find(subjectFilter)
        .populate("educatorId", "fullName username slug profilePicture")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10)),
      Post.countDocuments(subjectFilter),
    ]);

    res.status(200).json({
      success: true,
      message: "Posts retrieved successfully",
      data: {
        posts,
        pagination: {
          currentPage: parseInt(page, 10),
          totalPages: Math.ceil(totalPosts / parseInt(limit, 10)),
          totalPosts,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching posts by subject:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const getPostsBySpecialization = async (req, res) => {
  try {
    const { specialization } = req.params;
    const { page = 1, limit = 10 } = req.query;

    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);

    // Only show posts from active (non-disabled) educators
    const activeEducatorIds = await Educator.find({ status: "active" }).distinct("_id");

    const baseFilter = {
      $and: [
        { $or: [{ specializations: specialization }, { specialization }] },
        { educatorId: { $in: activeEducatorIds } },
      ],
    };

    const [posts, totalPosts] = await Promise.all([
      Post.find(baseFilter)
        .populate("educatorId", "fullName username slug profilePicture")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10)),
      Post.countDocuments(baseFilter),
    ]);

    res.status(200).json({
      success: true,
      message: "Posts retrieved successfully",
      data: {
        posts,
        pagination: {
          currentPage: parseInt(page, 10),
          totalPages: Math.ceil(totalPosts / parseInt(limit, 10)),
          totalPosts,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching posts by specialization:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

// Bulk create posts (dev-only)
export const bulkCreatePosts = async (req, res) => {
  try {
    if (handleValidation(req, res)) {
      return;
    }

    const postsInput = Array.isArray(req.body.posts) ? req.body.posts : [];

    const results = [];
    let created = 0;

    for (let index = 0; index < postsInput.length; index += 1) {
      const raw = postsInput[index] || {};

      try {
        const educator = await Educator.findById(raw.educatorId);

        if (!educator || educator.status !== "active") {
          results.push({
            index,
            success: false,
            error: "Educator not found or inactive",
          });
          continue;
        }

        const subjects = Array.isArray(raw.subjects)
          ? raw.subjects
          : raw.subject
            ? [raw.subject]
            : [];
        const specializations = Array.isArray(raw.specializations)
          ? raw.specializations
          : raw.specialization
            ? [raw.specialization]
            : [];

        const normalizedSubjects = subjects.map(
          (item) => item?.toLowerCase?.() ?? item
        );
        const uniqueSubjects = [...new Set(normalizedSubjects)];
        const uniqueSpecializations = [...new Set(specializations)];

        const post = await Post.create({
          educatorId: raw.educatorId,
          subjects: uniqueSubjects,
          specializations: uniqueSpecializations,
          title: raw.title,
          description: raw.description,
        });

        await Educator.findByIdAndUpdate(raw.educatorId, {
          $addToSet: { posts: post._id },
        });

        results.push({ index, success: true, data: post });
        created += 1;
      } catch (error) {
        results.push({
          index,
          success: false,
          error: error?.message || "Failed to create post",
        });
      }
    }

    return res.status(201).json({
      success: true,
      total: postsInput.length,
      created,
      failed: postsInput.length - created,
      results,
    });
  } catch (error) {
    console.error("Error in bulkCreatePosts:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const searchPosts = async (req, res) => {
  try {
    const { q } = req.query;
    const { page = 1, limit = 10 } = req.query;

    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);
    const filter = {
      $text: { $search: q },
    };

    const [posts, totalPosts] = await Promise.all([
      Post.find(filter)
        .populate("educatorId", "fullName username slug profilePicture")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10)),
      Post.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      message: "Posts retrieved successfully",
      data: {
        posts,
        pagination: {
          currentPage: parseInt(page, 10),
          totalPages: Math.ceil(totalPosts / parseInt(limit, 10)),
          totalPosts,
        },
      },
    });
  } catch (error) {
    console.error("Error searching posts:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const updatePost = async (req, res) => {
  try {
    if (handleValidation(req, res)) {
      return;
    }

    const { id } = req.params;
    const updateData = { ...req.body };

    if (Array.isArray(updateData.subjects)) {
      updateData.subjects = [
        ...new Set(
          updateData.subjects.map((item) => item?.toLowerCase?.() ?? item)
        ),
      ];
    } else if (updateData.subject) {
      updateData.subjects = [updateData.subject.toLowerCase()];
      delete updateData.subject;
    }

    if (Array.isArray(updateData.specializations)) {
      updateData.specializations = [...new Set(updateData.specializations)];
    } else if (updateData.specialization) {
      updateData.specializations = [updateData.specialization];
      delete updateData.specialization;
    }

    const post = await Post.findByIdAndUpdate(id, updateData, {
      new: true,
      runValidators: true,
    });

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    res.status(200).json({
      success: true,
      message: "Post updated successfully",
      data: post,
    });
  } catch (error) {
    console.error("Error updating post:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const deletePost = async (req, res) => {
  try {
    const { id } = req.params;
    const post = await Post.findByIdAndDelete(id);

    if (!post) {
      return res.status(404).json({
        success: false,
        message: "Post not found",
      });
    }

    await Educator.findByIdAndUpdate(post.educatorId, {
      $pull: { posts: post._id },
    });

    try {
      await notificationService.removeNotificationsForResource(
        "post",
        post._id
      );
    } catch (cleanupError) {
      console.error(
        "Error removing notifications for deleted post:",
        post._id,
        cleanupError
      );
    }

    res.status(200).json({
      success: true,
      message: "Post deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting post:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};
