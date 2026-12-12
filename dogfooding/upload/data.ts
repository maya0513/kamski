export type Role = "editor" | "member";

export interface User {
  id: string;
  email: string;
  passwordEnv: string;
  passwordHash: string;
  name: string;
  role: Role;
}

export interface PhotoPost {
  batchId: string | null;
  caption: string;
  contact: string;
  editionSize: number | null;
  featured: boolean;
  height: number;
  id: string;
  image: string | null;
  photoName: string;
  photoSize: number;
  photoType: string;
  photographer: string;
  receivedAt: string;
  submittedBy: string;
  thumbnailHeight: number;
  thumbnailWidth: number;
  title: string;
  width: number;
}

export const users: User[] = [
  {
    email: "editor@photodesk.example",
    id: "u-mina",
    name: "Mina Hart",
    passwordEnv: "DEMO_EDITOR_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$2dayw1GRQLs2MXf6jfJdEQ$UWT15v6DQoqTz_yAVZfJOvmbcE4iXuL9aj7Z2e8XwBk",
    role: "editor",
  },
  {
    email: "contributor@photodesk.example",
    id: "u-theo",
    name: "Theo Lane",
    passwordEnv: "DEMO_MEMBER_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$uWb1K9-_UGthv4k09MrYhA$7ooXAkIJDGRtF2v-q9MY8kuIm1HLqSpX0yS32Fbs-is",
    role: "member",
  },
];

export const seedPosts: PhotoPost[] = [
  {
    batchId: null,
    caption: "First light over the harbour, shot from the ferry pier.",
    contact: "mina@photodesk.example",
    editionSize: 25,
    featured: true,
    height: 900,
    id: "post-1",
    image: "harbor-dawn.png",
    photoName: "harbor-dawn.png",
    photoSize: 49276,
    photoType: "image/png",
    photographer: "Mina Hart",
    receivedAt: "2026-11-20T06:30:00.000Z",
    submittedBy: "Mina Hart",
    thumbnailHeight: 180,
    thumbnailWidth: 320,
    title: "Harbor at dawn",
    width: 1600,
  },
  {
    batchId: null,
    caption: "",
    contact: "theo@photodesk.example",
    editionSize: null,
    featured: false,
    height: 900,
    id: "post-2",
    image: "studio-still.png",
    photoName: "studio-still.png",
    photoSize: 30412,
    photoType: "image/png",
    photographer: "Theo Lane",
    receivedAt: "2026-11-22T14:05:00.000Z",
    submittedBy: "Theo Lane",
    thumbnailHeight: 320,
    thumbnailWidth: 320,
    title: "Studio still life",
    width: 900,
  },
];
