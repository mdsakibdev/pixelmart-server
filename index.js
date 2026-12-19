import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { connectDB, getDB } from "./src/config/db.js";
import categoriesRoute from "./src/routes/categories.js";
import productsRoute from "./src/routes/products.js";
import creatorsRoute from "./src/routes/creators.js";
import meRoute from "./src/routes/me.js";
import paymentsRoute from "./src/routes/payments.js";
import buyerRoute from "./src/routes/buyer.js";
import sellersRoute from "./src/routes/sellers.js";
import adminRoute from "./src/routes/admin.js";
import sellerRoute from "./src/routes/seller.js";
import reviewsRoute from "./src/routes/reviews.js";
import aiRoute from "./src/routes/ai.js";


dotenv.config();

const app = express();
const port = process.env.PORT || 5000;

app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    credentials: true,
  })
);
app.use(express.json());

app.get("/", (req, res) => {
  res.send({ message: "PixelMart server is running" });
});

app.get("/api/health", (req, res) => {
  res.send({
    status: "ok",
    server: "pixelmart-server",
    db: getDB() ? "connected" : "not connected",
  });
});

app.use(async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    res.status(500).json({ message: "Database connection failed" });
  }
});

app.use("/api/categories", categoriesRoute);
app.use("/api/products", productsRoute);
app.use("/api/creators", creatorsRoute);
app.use("/api/me", meRoute);
app.use("/api/payments", paymentsRoute);
app.use("/api/buyer", buyerRoute);
app.use("/api/sellers", sellersRoute);
app.use("/api/admin", adminRoute);
app.use("/api/seller", sellerRoute);
app.use("/api/reviews", reviewsRoute);
app.use("/api/ai", aiRoute);

app.use((req, res) => {
  res.status(404).send({ message: "Route not found" });
});

connectDB().catch((error) => console.error("MongoDB connection failed:", error.message));

app.listen(port, () => {
  console.log(`PixelMart server is running on port ${port}`);
});