import { Router } from "express";
import { verifyToken } from "../middleware/auth.js";

const router = Router();

// GET /api/me — who am I? Only works with a valid token.
// This is our test route for the JWT middleware; dashboards and
// checkout will use the same verifyToken protection.
router.get("/", verifyToken, (req, res) => {
  res.send(req.user);
});

export default router;
