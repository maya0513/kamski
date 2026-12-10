export type Role = "editor" | "member";

export interface User {
  id: string;
  email: string;
  password: string;
  name: string;
  role: Role;
}

export interface PhotoPost {
  caption: string;
  contact: string;
  editionSize: number | null;
  featured: boolean;
  id: string;
  image: string | null;
  photoName: string;
  photoSize: number;
  photoType: string;
  photographer: string;
  receivedAt: string;
  submittedBy: string;
  title: string;
}

export const users: User[] = [
  {
    email: "editor@photodesk.example",
    id: "u-mina",
    name: "Mina Hart",
    password: "darkroom",
    role: "editor",
  },
  {
    email: "contributor@photodesk.example",
    id: "u-theo",
    name: "Theo Lane",
    password: "aperture",
    role: "member",
  },
];

export const seedPosts: PhotoPost[] = [
  {
    caption: "First light over the harbour, shot from the ferry pier.",
    contact: "mina@photodesk.example",
    editionSize: 25,
    featured: true,
    id: "post-1",
    image: "harbor-dawn.png",
    photoName: "harbor-dawn.png",
    photoSize: 49276,
    photoType: "image/png",
    photographer: "Mina Hart",
    receivedAt: "2026-11-20T06:30:00.000Z",
    submittedBy: "Mina Hart",
    title: "Harbor at dawn",
  },
  {
    caption: "",
    contact: "theo@photodesk.example",
    editionSize: null,
    featured: false,
    id: "post-2",
    image: "studio-still.png",
    photoName: "studio-still.png",
    photoSize: 30412,
    photoType: "image/png",
    photographer: "Theo Lane",
    receivedAt: "2026-11-22T14:05:00.000Z",
    submittedBy: "Theo Lane",
    title: "Studio still life",
  },
];
