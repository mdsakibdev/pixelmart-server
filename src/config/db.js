import { MongoClient } from "mongodb";

let db;

export async function connectDB() {
  if (db) return db;

  const client = new MongoClient(process.env.MONGODB_URI, {
    maxPoolSize: 10,
    maxIdleTimeMS: 60000,
  });

  await client.connect();
  db = client.db("pixelmart");
  console.log("PixelMart MongoDB connected");
  return db;
}

export function getDB() {
  return db;
}