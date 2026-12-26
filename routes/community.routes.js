const upload = require("../utils/multer");
const {
  CreateCommunityPost,
  EditCommunityPost,
  PublishCommunityPost,
  GetCommunityPost,
  DeleteCommunityPost,
  addStudentToRemovedList,
  removeStudentFromRemovedList,
  PostComment,
  DeleteComment,
  EditComment,
  FetchAllComments,
} = require("../controllers/community.controller");
const { requireAuth, requireAdmin } = require("../middleware/auth");

const router = require("express").Router();
require("dotenv").config();

// --- Moderation: admin only --------------------------------------------
router.post("/createCommunityPost", ...requireAdmin, upload.single("image"), CreateCommunityPost);
router.post("/editCommunityPost", ...requireAdmin, upload.single("image"), EditCommunityPost);
router.post("/publishCommunityPost", ...requireAdmin, PublishCommunityPost);
router.post("/addStudentToRemovedList", ...requireAdmin, addStudentToRemovedList);
router.post("/removeStudentFromRemovedList", ...requireAdmin, removeStudentFromRemovedList);
router.delete("/deleteCommunityPost", ...requireAdmin, DeleteCommunityPost);

// --- Participation: signed-in members ----------------------------------
// NOTE: DeleteComment/EditComment must additionally check that the caller owns
// the comment - that ownership test belongs in the controller, which currently
// takes the author id from the request body. Flagged in AUDIT.md.
router.post("/postComment", ...requireAdmin, upload.array("media"), PostComment);
router.post("/deleteComment", ...requireAdmin, DeleteComment);
router.post("/editComment", ...requireAdmin, EditComment);
router.get("/getCommunity", ...requireAdmin, GetCommunityPost);
router.get("/fetchAllComments", ...requireAdmin, FetchAllComments);

// Students: the dashboard's published groups; the author is the signed-in user.
const sc = require("../controllers/studentCommunity.controller");
router.get("/groups", requireAuth, sc.ListGroups);
router.get("/groups/:id/messages", requireAuth, sc.ListMessages);
router.post("/groups/:id/messages", requireAuth, sc.PostMessage);
router.post("/groups/:id/join", requireAuth, sc.Join);
router.post("/groups/:id/leave", requireAuth, sc.Leave);
router.post("/groups/:id/messages/:messageId/report", requireAuth, sc.ReportMessage);
router.get("/groups/:id/members/public", requireAuth, sc.StudentMembers);
// Attachments load in <img>/Image.network, which send no token; ids are random.
router.get("/media/:id", sc.GetMedia);
// Staff: messages students reported.
router.get("/reports", ...requireAdmin, sc.ListReports);
router.delete("/reports/:messageId", ...requireAdmin, sc.DismissReport);
// Staff: members, remove / ban / unban.
router.get("/groups/:id/members", ...requireAdmin, sc.ListMembers);
router.get("/groups/:id/details", ...requireAdmin, sc.GetDetails);
router.put("/groups/:id/details", ...requireAdmin, sc.SaveDetails);
router.post("/groups/:id/members/:uid/:action", ...requireAdmin, sc.ModerateMember);
router.delete("/groups/:id/messages/:messageId", requireAuth, sc.DeleteMessage);

module.exports = router;
