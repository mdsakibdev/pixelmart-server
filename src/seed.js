import dotenv from "dotenv";
import { connectDB } from "./config/db.js";

dotenv.config();

// Demo data so the marketplace has real products to show.
// Run once: node src/seed.js
const categories = [
  { name: "Website Templates", slug: "website-templates" },
  { name: "UI Kits", slug: "ui-kits" },
  { name: "Source Code", slug: "source-code" },
  { name: "Graphics & Illustrations", slug: "graphics" },
  { name: "E-books", slug: "e-books" },
  { name: "Presentation Templates", slug: "presentations" },
];

const img = (id) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=80`;

const sellers = [
  { sellerId: "seed-seller-1", sellerName: "Arif Rahman", sellerImage: "" },
  { sellerId: "seed-seller-2", sellerName: "Nusrat Jahan", sellerImage: "" },
  { sellerId: "seed-seller-3", sellerName: "Tanvir Hasan", sellerImage: "" },
];

const products = [
  ["Nova SaaS Landing Template", "Website Templates", 49, 79, 4.9, 1320, "ZIP", "Next.js", img("photo-1467232004584-a241de8bcf5d"), 0],
  ["Pixel UI Kit Pro", "UI Kits", 39, 59, 4.8, 980, "FIG", "Figma", img("photo-1559028012-481c04fa702d"), 1],
  ["ShopNest E-commerce Source Code", "Source Code", 89, 129, 5.0, 640, "ZIP", "React", img("photo-1556742049-0cfed4f6a45d"), 2],
  ["Mobile App UI Bundle", "UI Kits", 29, 45, 4.7, 1540, "FIG", "Figma", img("photo-1551650975-87deedd944c3"), 1],
  ["Portfolio Website Template", "Website Templates", 24, 39, 4.6, 870, "ZIP", "HTML", img("photo-1499951360447-b19be8fe80f5"), 0],
  ["Brand Identity Graphics Pack", "Graphics & Illustrations", 34, 54, 4.8, 720, "AI", "Illustrator", img("photo-1558655146-9f40138edfeb"), 2],
  ["Modern Illustration Set", "Graphics & Illustrations", 19, 29, 4.5, 1110, "SVG", "Illustrator", img("photo-1541961017774-22349e4a1262"), 1],
  ["JavaScript Mastery E-book", "E-books", 15, 25, 4.9, 2030, "PDF", "PDF", img("photo-1481627834876-b7833e8f5570"), 2],
  ["Pitch Deck Presentation Template", "Presentation Templates", 27, 42, 4.7, 560, "PPTX", "PowerPoint", img("photo-1557804506-669a67965ba0"), 0],
  ["Admin Dashboard Template", "Website Templates", 59, 89, 4.8, 910, "ZIP", "React", img("photo-1551288049-bebda4e38f71"), 2],
  ["Design System Starter Kit", "UI Kits", 44, 69, 4.9, 480, "FIG", "Figma", img("photo-1581291518857-4e27b48ff24e"), 1],
  ["Full-Stack Blog Source Code", "Source Code", 69, 99, 4.6, 390, "ZIP", "Node.js", img("photo-1499750310107-5fef28a66643"), 0],
].map(([name, category, price, oldPrice, rating, totalSales, fileType, software, thumbnail, sellerIndex], i) => ({
  name,
  category,
  price,
  oldPrice,
  rating,
  reviewCount: Math.round(totalSales / 12),
  totalSales,
  fileType,
  fileSize: `${12 + i * 7} MB`,
  software,
  thumbnail,
  previewImages: [thumbnail],
  description: `${name} — a premium digital product by an independent creator on PixelMart. Instant download after purchase, lifetime updates included.`,
  tags: [category.toLowerCase(), software.toLowerCase(), "premium", "digital"],
  status: "approved",
  fileKey: `seed/product-${i + 1}.zip`,
  ...sellers[sellerIndex],
  createdAt: new Date(Date.now() - i * 86400000),
  updatedAt: new Date(),
}));

async function seed() {
  const db = await connectDB();

  const categoryCount = await db.collection("categories").countDocuments();
  if (categoryCount === 0) {
    await db.collection("categories").insertMany(categories);
    console.log(`Inserted ${categories.length} categories`);
  } else {
    console.log("Categories already exist, skipped");
  }

  const productCount = await db.collection("products").countDocuments();
  if (productCount === 0) {
    await db.collection("products").insertMany(products);
    console.log(`Inserted ${products.length} products`);
  } else {
    console.log("Products already exist, skipped");
  }

  process.exit(0);
}

seed().catch((error) => {
  console.error("Seed failed:", error.message);
  process.exit(1);
});
