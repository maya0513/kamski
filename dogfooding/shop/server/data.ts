export type Role = "admin" | "member";

export interface Product {
  slug: string;
  name: string;
  price: number;
  category: string;
  stock: number;
  description: string;
  image: string;
  accent: string;
}

export interface User {
  id: string;
  email: string;
  passwordEnv: string;
  passwordHash: string;
  name: string;
  role: Role;
}

export interface OrderLine {
  productId: string;
  name: string;
  price: number;
  qty: number;
}

export interface Order {
  address: string;
  couponCode: string | null;
  discount: number;
  id: string;
  lines: OrderLine[];
  placedAt: string;
  status: "cancelled" | "paid" | "placed";
  subtotal: number;
  total: number;
  userId: string;
  userName: string;
}

export interface Coupon {
  code: string;
  maxUses: number;
  minTotal: number;
  percent: number;
}

export const coupons: Coupon[] = [
  { code: "WELCOME10", maxUses: 100, minTotal: 0, percent: 10 },
  { code: "BIGSPEND20", maxUses: 20, minTotal: 10000, percent: 20 },
  { code: "LASTONE50", maxUses: 1, minTotal: 0, percent: 50 },
];

export const products: Product[] = [
  {
    slug: "canvas-tote",
    name: "Canvas tote bag",
    price: 2400,
    category: "bags",
    stock: 14,
    description: "A sturdy everyday tote with an inside pocket and reinforced handles.",
    image: "canvas-tote.png",
    accent: "#b3543f",
  },
  {
    slug: "enamel-mug",
    name: "Enamel mug",
    price: 1800,
    category: "kitchen",
    stock: 8,
    description: "A cream enamel mug that holds a generous pour of coffee or tea.",
    image: "enamel-mug.png",
    accent: "#3f7ab3",
  },
  {
    slug: "notebook-set",
    name: "Notebook set (3 pack)",
    price: 1200,
    category: "stationery",
    stock: 23,
    description: "Three pocket notebooks with dotted, ruled, and plain pages.",
    image: "notebook-set.png",
    accent: "#4d8a4f",
  },
  {
    slug: "brass-lamp",
    name: "Brass desk lamp",
    price: 7200,
    category: "home",
    stock: 5,
    description: "A small brass lamp with a warm bulb and a satisfyingly heavy base.",
    image: "brass-lamp.png",
    accent: "#c9862b",
  },
  {
    slug: "workshop-ticket",
    name: "Saturday workshop ticket",
    price: 6000,
    category: "experiences",
    stock: 3,
    description: "One seat at the Saturday repair workshop. Tools and tea provided.",
    image: "workshop-ticket.png",
    accent: "#8a6d3b",
  },
  {
    slug: "wooden-stool",
    name: "Wooden stool",
    price: 9800,
    category: "furniture",
    stock: 0,
    description: "A three-legged stool turned from a single piece of ash. Currently sold out.",
    image: "wooden-stool.png",
    accent: "#7a4d8a",
  },
];

export const users: User[] = [
  {
    id: "u-mina",
    email: "mina@corner-shop.example",
    passwordEnv: "DEMO_ADMIN_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$dKJapBYi9dvBBjJg3XNu7g$5YhEFQG9GKjzXIvxqSS6_zv4cJHsN0cDdXiotvaewPc",
    name: "Mina Sato",
    role: "admin",
  },
  {
    id: "u-ren",
    email: "ren@corner-shop.example",
    passwordEnv: "DEMO_MEMBER_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$i3ovGaQxmQLgIjlmtJKXYQ$X2H49U78xHsThRFFBBxaB0A0rzhNuyzMNTKMs0gqGzQ",
    name: "Ren Ito",
    role: "member",
  },
];
