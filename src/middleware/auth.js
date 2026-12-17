import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";

// BetterAuth (in the Next.js client) signs a JWT for the logged-in
// user. Express cannot see the browser cookie, so the client sends
// this token in the Authorization header instead.
//
// How verification works:
// 1. BetterAuth publishes its PUBLIC key at /api/auth/jwks.
// 2. jwtVerify checks the token's signature with that public key.
//    Only BetterAuth holds the private key, so nobody can forge one.
// 3. We still load the user from MongoDB to get the CURRENT role
//    and blocked status — we never trust a role sent by the client.
// Fallback included: ES module imports run before dotenv loads
// in index.js, so CLIENT_URL may not be ready at import time.
const CLIENT_URL = process.env.CLIENT_URL || "http://localhost:3000";
const JWKS = createRemoteJWKSet(new URL(`${CLIENT_URL}/api/auth/jwks`));

export async function verifyToken(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) {
      return res.status(401).send({ message: "Unauthorized: no token" });
    }

    const { payload } = await jwtVerify(token, JWKS);

    const user = await getDB()
      .collection("user")
      .findOne({ _id: new ObjectId(payload.sub) });
    if (!user) {
      return res.status(401).send({ message: "Unauthorized: user not found" });
    }
    if (user.isBlocked) {
      return res.status(403).send({ message: "Your account is blocked" });
    }

    req.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      image: user.image || "",
      role: user.role || "buyer",
    };
    next();
  } catch (error) {
    return res.status(401).send({ message: "Unauthorized: invalid token" });
  }
}

// Usage: router.get("/admin-only", verifyToken, verifyRole("admin"), handler)
export function verifyRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res
        .status(403)
        .send({ message: "Forbidden: you do not have access" });
    }
    next();
  };
}

export const verifyAdmin = verifyRole("admin");
export const verifySeller = verifyRole("seller", "admin");
export const verifyBuyer = verifyRole("buyer", "admin");
