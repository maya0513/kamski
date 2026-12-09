export type Era = "Triassic" | "Jurassic" | "Cretaceous";
export type Diet = "herbivore" | "carnivore" | "omnivore";
export type Role = "admin" | "member";

export interface Specimen {
  slug: string;
  name: string;
  latin: string;
  era: Era;
  diet: Diet;
  lengthM: number;
  weightKg: number;
  foundYear: number;
  region: string;
  blurb: string;
  image: string;
  accent: string;
}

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
  password: string;
  name: string;
  role: Role;
}

export interface Article {
  slug: string;
  title: string;
  date: string;
  description: string;
}

export interface OrderLine {
  productId: string;
  name: string;
  price: number;
  qty: number;
}

export interface Order {
  id: string;
  userId: string;
  userName: string;
  lines: OrderLine[];
  total: number;
  address: string;
  placedAt: string;
}

export interface Appraisal {
  id: string;
  submitter: string;
  contact: string;
  fossilName: string;
  lengthCm: number | null;
  note: string;
  photoName: string;
  photoSize: number;
  photoType: string;
  receivedAt: string;
  willingToLend: boolean;
}

export const specimens: Specimen[] = [
  {
    slug: "tyrannosaurus",
    name: "Tyrannosaurus",
    latin: "Tyrannosaurus rex",
    era: "Cretaceous",
    diet: "carnivore",
    lengthM: 12.3,
    weightKg: 8800,
    foundYear: 1902,
    region: "Hell Creek, Montana",
    blurb:
      "The institute's signature specimen. Our skeleton is about 94 percent complete, including the famous banana-sized teeth.",
    image: "tyrannosaurus.png",
    accent: "#b3543f",
  },
  {
    slug: "triceratops",
    name: "Triceratops",
    latin: "Triceratops horridus",
    era: "Cretaceous",
    diet: "herbivore",
    lengthM: 9,
    weightKg: 6000,
    foundYear: 1889,
    region: "Lance Formation, Wyoming",
    blurb:
      "A three-horned herbivore with a frill that still starts arguments at staff meetings. The skull alone weighs over a tonne.",
    image: "triceratops.png",
    accent: "#3f7ab3",
  },
  {
    slug: "brachiosaurus",
    name: "Brachiosaurus",
    latin: "Brachiosaurus altithorax",
    era: "Jurassic",
    diet: "herbivore",
    lengthM: 22,
    weightKg: 56000,
    foundYear: 1900,
    region: "Morrison Formation, Colorado",
    blurb:
      "A high-browsing giant whose forelimbs are longer than its hind limbs, a body plan closer to a giraffe than to other sauropods.",
    image: "brachiosaurus.png",
    accent: "#4d8a4f",
  },
  {
    slug: "velociraptor",
    name: "Velociraptor",
    latin: "Velociraptor mongoliensis",
    era: "Cretaceous",
    diet: "carnivore",
    lengthM: 2,
    weightKg: 15,
    foundYear: 1923,
    region: "Flaming Cliffs, Gobi Desert",
    blurb:
      "Turkey-sized, feathered, and tired of being compared to its much larger film namesakes. The sickle claw is real, though.",
    image: "velociraptor.png",
    accent: "#8a6d3b",
  },
  {
    slug: "stegosaurus",
    name: "Stegosaurus",
    latin: "Stegosaurus stenops",
    era: "Jurassic",
    diet: "herbivore",
    lengthM: 9,
    weightKg: 5000,
    foundYear: 1877,
    region: "Morrison Formation, Colorado",
    blurb:
      "Seventeen plates along the back and four spikes on the tail. The brain was the size of a walnut, and it did fine anyway.",
    image: "stegosaurus.png",
    accent: "#7a4d8a",
  },
  {
    slug: "ankylosaurus",
    name: "Ankylosaurus",
    latin: "Ankylosaurus magniventris",
    era: "Cretaceous",
    diet: "herbivore",
    lengthM: 6.25,
    weightKg: 4800,
    foundYear: 1906,
    region: "Hell Creek, Montana",
    blurb:
      "A walking bunker: fused skull bones, bony eyelids, and a tail club that could swing with the force of a wrecking ball.",
    image: "ankylosaurus.png",
    accent: "#5b6e46",
  },
  {
    slug: "archaeopteryx",
    name: "Archaeopteryx",
    latin: "Archaeopteryx lithographica",
    era: "Jurassic",
    diet: "carnivore",
    lengthM: 0.5,
    weightKg: 1,
    foundYear: 1861,
    region: "Solnhofen, Germany",
    blurb:
      "Half reptile, half bird, and entirely a headline in 1861. Our cast shows the feather impressions in the limestone slab.",
    image: "archaeopteryx.png",
    accent: "#3b7a8a",
  },
  {
    slug: "coelophysis",
    name: "Coelophysis",
    latin: "Coelophysis bauri",
    era: "Triassic",
    diet: "carnivore",
    lengthM: 3,
    weightKg: 27,
    foundYear: 1889,
    region: "Ghost Ranch, New Mexico",
    blurb:
      "One of the earliest dinosaurs, preserved at Ghost Ranch in a bonebed of hundreds of individuals swept away together.",
    image: "coelophysis.png",
    accent: "#a05a2c",
  },
  {
    slug: "plateosaurus",
    name: "Plateosaurus",
    latin: "Plateosaurus engelhardti",
    era: "Triassic",
    diet: "herbivore",
    lengthM: 8,
    weightKg: 2000,
    foundYear: 1834,
    region: "Baden-Württemberg, Germany",
    blurb:
      "A prosauropod that could rear up on its hind legs to browse. More Plateosaurus fossils are known than people realize.",
    image: "plateosaurus.png",
    accent: "#647d4a",
  },
];

export const products: Product[] = [
  {
    slug: "plush-trex",
    name: "T. rex plush (40 cm)",
    price: 3800,
    category: "plush",
    stock: 14,
    description: "A scientifically proportioned tyrannosaur plush, tiny arms included.",
    image: "plush-trex.png",
    accent: "#b3543f",
  },
  {
    slug: "fossil-kit",
    name: "Fossil excavation kit",
    price: 5400,
    category: "kits",
    stock: 8,
    description: "A plaster block, brush, chisel, and a real fragment of dinosaur bone inside.",
    image: "fossil-kit.png",
    accent: "#8a6d3b",
  },
  {
    slug: "field-guide",
    name: "Field guide to the Mesozoic",
    price: 2600,
    category: "books",
    stock: 23,
    description: "The book our own field teams carry: 212 species, keyed by era and formation.",
    image: "field-guide.png",
    accent: "#3f7ab3",
  },
  {
    slug: "amber-pendant",
    name: "Amber pendant",
    price: 7200,
    category: "goods",
    stock: 5,
    description: "Baltic amber with a genuine insect inclusion, mounted on a silver chain.",
    image: "amber-pendant.png",
    accent: "#c9862b",
  },
  {
    slug: "dig-ticket",
    name: "Guided dig experience (1 day)",
    price: 12000,
    category: "experiences",
    stock: 3,
    description: "One day at the Sector 7 dig with our preparators. Boots and brushes provided.",
    image: "dig-ticket.png",
    accent: "#4d8a4f",
  },
  {
    slug: "skeleton-model",
    name: "Triceratops skeleton model (1:20)",
    price: 9800,
    category: "models",
    stock: 0,
    description: "A 214-part skeleton model cast from our own specimen. Currently out of stock.",
    image: "skeleton-model.png",
    accent: "#7a4d8a",
  },
];

export const users: User[] = [
  {
    id: "u-ada",
    email: "ada@saurus.example",
    password: "amber",
    name: "Ada Kaseki",
    role: "admin",
  },
  {
    id: "u-kenji",
    email: "kenji@saurus.example",
    password: "fern",
    name: "Kenji Mori",
    role: "member",
  },
];

export const articles: Article[] = [
  {
    slug: "first-field-season",
    title: "Notes from our first field season",
    date: "2026-11-18",
    description:
      "What six weeks at Sector 7 taught us about mud, patience, and jackets made of plaster.",
  },
  {
    slug: "reading-bonebeds",
    title: "How to read a bonebed",
    date: "2026-11-27",
    description:
      "A bonebed is a crime scene and a census at once. Here is how our team separates the two stories.",
  },
  {
    slug: "night-at-the-dig",
    title: "Night watch at the dig site",
    date: "2026-12-03",
    description: "Tarps, thermoses, and the strange hours when the quarry belongs to the owls.",
  },
];
