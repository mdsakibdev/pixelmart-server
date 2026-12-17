import express from "express";
import cors from "cors";
import dotenv from "dotenv";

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
  res.send({ status: "ok", server: "pixelmart-server" });
});

app.use((req, res) => {
  res.status(404).send({ message: "Route not found" });
});

app.listen(port, () => {
  console.log(`PixelMart server is running on port ${port}`);
});