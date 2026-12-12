export type Role = "admin" | "member";

export type RecordStatus = "active" | "archived" | "paused";

export interface User {
  email: string;
  id: string;
  name: string;
  passwordEnv: string;
  passwordHash: string;
  role: Role;
}

export interface ConsoleRecord {
  id: string;
  owner: string;
  status: RecordStatus;
  summary: string;
  title: string;
  updatedAt: string;
}

export const users: User[] = [
  {
    email: "admin@console.example",
    id: "u-admin",
    name: "Alex Morgan",
    passwordEnv: "DEMO_ADMIN_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$XSVnlq_tc3izNkQHXndr0w$WDqFlskractf3gc9bGMyz0zWuEQVpvJM0N2tN22p1mE",
    role: "admin",
  },
  {
    email: "member@console.example",
    id: "u-member",
    name: "Jamie Park",
    passwordEnv: "DEMO_MEMBER_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$-drm2DXnuiJvlzD4ucTCoQ$AGajo0w3XDmGQMQ_fYgujZhnjnxLAmr38a42n4JpPKI",
    role: "member",
  },
];

export const records: ConsoleRecord[] = [
  {
    id: "record-1",
    owner: "Alex Morgan",
    status: "active",
    summary: "Quarterly access review for the operations workspace.",
    title: "Access review",
    updatedAt: "2026-11-02",
  },
  {
    id: "record-2",
    owner: "Jamie Park",
    status: "active",
    summary: "Inventory of shared dashboards and their owners.",
    title: "Dashboard inventory",
    updatedAt: "2026-11-05",
  },
  {
    id: "record-3",
    owner: "Alex Morgan",
    status: "paused",
    summary: "Migration checklist waiting on a maintenance window.",
    title: "Migration checklist",
    updatedAt: "2026-11-09",
  },
  {
    id: "record-4",
    owner: "Jamie Park",
    status: "active",
    summary: "Escalation contacts for the fictional support rota.",
    title: "Escalation contacts",
    updatedAt: "2026-11-12",
  },
  {
    id: "record-5",
    owner: "Alex Morgan",
    status: "archived",
    summary: "Retired naming conventions kept for reference.",
    title: "Naming conventions",
    updatedAt: "2026-11-15",
  },
  {
    id: "record-6",
    owner: "Jamie Park",
    status: "active",
    summary: "Weekly summary of open operational tasks.",
    title: "Weekly task summary",
    updatedAt: "2026-11-18",
  },
  {
    id: "record-7",
    owner: "Alex Morgan",
    status: "paused",
    summary: "Audit log sampling plan for the next quarter.",
    title: "Audit sampling plan",
    updatedAt: "2026-11-21",
  },
  {
    id: "record-8",
    owner: "Jamie Park",
    status: "archived",
    summary: "Closed onboarding cohort and its final notes.",
    title: "Onboarding cohort",
    updatedAt: "2026-11-24",
  },
  {
    id: "record-9",
    owner: "Alex Morgan",
    status: "active",
    summary: "Release calendar for internal tools.",
    title: "Release calendar",
    updatedAt: "2026-11-27",
  },
];
