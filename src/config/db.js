import "dotenv/config";
import { MongoClient } from "mongodb";

// One shared MongoDB connection for the whole server.
// Opening a new connection per request would pile up
// connections on Atlas, so every route reuses this one.
const client = new MongoClient(process.env.MONGODB_URI, {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 10000,
});

let db;

// Indexes on the fields we query most often (challenge
// requirement). Without them MongoDB scans every document;
// with them, Explore filters, dashboards and searches stay
// fast as data grows. createIndex is safe to run on every
// start: if the index already exists, nothing changes.
async function createIndexes(database) {
  try {
    await Promise.all([
      // Explore: approved products by category / best-selling
      database.collection("products").createIndex({ status: 1, category: 1 }),
      database.collection("products").createIndex({ status: 1, totalSales: -1 }),
      // Seller dashboard: my products by status
      database.collection("products").createIndex({ sellerId: 1, status: 1 }),
      // Search by product name
      database.collection("products").createIndex({ name: 1 }),
      // Buyer purchases / admin order list
      database.collection("orders").createIndex({ buyerId: 1, createdAt: -1 }),
      database.collection("orders").createIndex({ status: 1, createdAt: -1 }),
      // Product reviews / buyer my-reviews
      database.collection("reviews").createIndex({ productId: 1, status: 1 }),
      database.collection("reviews").createIndex({ buyerId: 1 }),
      // Login lookup + admin user list by role
      // (non-unique on purpose: Better Auth manages its own
      // user records, we never fight it over constraints)
      // user email index is owned by Better Auth (unique) - do not create here
      database.collection("user").createIndex({ role: 1 }),
      // Admin payment list
      database.collection("payments").createIndex({ buyerId: 1, createdAt: -1 }),
    ]);
    console.log("PixelMart MongoDB indexes ready");
  } catch (error) {
    // Indexes are a speed helper, never a reason to crash.
    console.error("Index creation failed (server continues):", error.message);
  }
}

export async function connectDB() {
  if (!db) {
    await client.connect();
    db = client.db("pixelmart");
    console.log("PixelMart MongoDB connected");
    await createIndexes(db);
  }
  return db;
}

export function getDB() {
  // On Vercel each request may hit a fresh serverless
  // instance where connectDB() has not finished yet.
  // The MongoDB driver connects automatically on the
  // first query, so hand back the database handle
  // directly instead of throwing.
  if (!db) {
    db = client.db("pixelmart");
  }
  return db;
}
