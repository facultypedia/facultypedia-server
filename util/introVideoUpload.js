import path from "path";
import multer from "multer";

// Shared disk-storage multer instance for course/educator/webinar intro videos.
// A string destination makes multer create the directory once at startup.
export const introVideoUpload = multer({
  storage: multer.diskStorage({
    destination: path.join(process.cwd(), "tmp", "uploads"),
    filename: (_req, file, cb) => {
      const ext = path.extname(file?.originalname || "");
      cb(null, `${Date.now()}-${file.fieldname}${ext}`);
    },
  }),
  limits: {
    fileSize: 500 * 1024 * 1024, // 500MB cap for intro videos
  },
});
