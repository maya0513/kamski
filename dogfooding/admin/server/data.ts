export type Role = "admin" | "member" | "viewer";

export type RecordStatus = "active" | "archived" | "paused";

export interface User {
  authVersion: number;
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
  version: number;
}

export const users: User[] = [
  {
    authVersion: 1,
    email: "admin@console.example",
    id: "u-admin",
    name: "Alex Morgan",
    passwordEnv: "DEMO_ADMIN_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$XSVnlq_tc3izNkQHXndr0w$WDqFlskractf3gc9bGMyz0zWuEQVpvJM0N2tN22p1mE",
    role: "admin",
  },
  {
    authVersion: 1,
    email: "viewer@console.example",
    id: "u-viewer",
    name: "Robin Chen",
    passwordEnv: "DEMO_VIEWER_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$1y1-0H1QpRDf3y5REWGc4g$NZbh3JNC9uQuYsfytyboxsH-ygJNfq8iJCMc6uMWOlI",
    role: "viewer",
  },
  {
    authVersion: 1,
    email: "member@console.example",
    id: "u-member",
    name: "Jamie Park",
    passwordEnv: "DEMO_MEMBER_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$-drm2DXnuiJvlzD4ucTCoQ$AGajo0w3XDmGQMQ_fYgujZhnjnxLAmr38a42n4JpPKI",
    role: "member",
  },
];

const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+$/u;

export function usersWithAdminEmail(adminEmail: string | undefined): User[] {
  if (adminEmail === undefined) {
    return users.map((user) => ({ ...user }));
  }
  const email = adminEmail.trim();
  if (!EMAIL_ADDRESS.test(email)) {
    throw new Error("ADMIN_EMAIL must be an email address");
  }
  const taken = users.some(
    (user) => user.role !== "admin" && user.email.toLowerCase() === email.toLowerCase(),
  );
  if (taken) {
    throw new Error("ADMIN_EMAIL must differ from the other console users' email addresses");
  }
  return users.map((user) => (user.role === "admin" ? { ...user, email } : { ...user }));
}

const seedRecords: ConsoleRecord[] = [
  {
    id: "record-1",
    owner: "Alex Morgan",
    status: "active",
    summary: "Quarterly access review for the operations workspace.",
    title: "Access review",
    updatedAt: "2026-11-02",
    version: 1,
  },
  {
    id: "record-2",
    owner: "Jamie Park",
    status: "active",
    summary: "Inventory of shared dashboards and their owners.",
    title: "Dashboard inventory",
    updatedAt: "2026-11-05",
    version: 1,
  },
  {
    id: "record-3",
    owner: "Alex Morgan",
    status: "paused",
    summary: "Migration checklist waiting on a maintenance window.",
    title: "Migration checklist",
    updatedAt: "2026-11-09",
    version: 1,
  },
  {
    id: "record-4",
    owner: "Jamie Park",
    status: "active",
    summary: "Escalation contacts for the fictional support rota.",
    title: "Escalation contacts",
    updatedAt: "2026-11-12",
    version: 1,
  },
  {
    id: "record-5",
    owner: "Alex Morgan",
    status: "archived",
    summary: "Retired naming conventions kept for reference.",
    title: "Naming conventions",
    updatedAt: "2026-11-15",
    version: 1,
  },
  {
    id: "record-6",
    owner: "Jamie Park",
    status: "active",
    summary: "Weekly summary of open operational tasks.",
    title: "Weekly task summary",
    updatedAt: "2026-11-18",
    version: 1,
  },
  {
    id: "record-7",
    owner: "Alex Morgan",
    status: "paused",
    summary: "Audit log sampling plan for the next quarter.",
    title: "Audit sampling plan",
    updatedAt: "2026-11-21",
    version: 1,
  },
  {
    id: "record-8",
    owner: "Jamie Park",
    status: "archived",
    summary: "Closed onboarding cohort and its final notes.",
    title: "Onboarding cohort",
    updatedAt: "2026-11-24",
    version: 1,
  },
  {
    id: "record-9",
    owner: "Alex Morgan",
    status: "active",
    summary: "Release calendar for internal tools.",
    title: "Release calendar",
    updatedAt: "2026-11-27",
    version: 1,
  },
];

const generatedOwners = ["Alex Morgan", "Jamie Park", "Robin Chen"];
const generatedStatuses: RecordStatus[] = ["active", "paused", "archived"];
const generatedTopics = [
  "Access review",
  "Dashboard inventory",
  "Migration checklist",
  "Escalation contacts",
  "Naming conventions",
  "Weekly task summary",
  "Audit sampling plan",
  "Onboarding cohort",
  "Release calendar",
  "Vendor register",
];

export const records: ConsoleRecord[] = [
  ...seedRecords,
  ...Array.from({ length: 231 }, (_, index) => {
    const n = index + 10;
    return {
      id: `record-${n}`,
      owner: generatedOwners[index % generatedOwners.length] as string,
      status: generatedStatuses[index % generatedStatuses.length] as RecordStatus,
      summary: `Generated console record ${n} for pagination over a larger catalog.`,
      title: `${generatedTopics[index % generatedTopics.length] as string} ${n}`,
      updatedAt: `2026-${String((index % 12) + 1).padStart(2, "0")}-${String((index % 28) + 1).padStart(2, "0")}`,
      version: 1,
    };
  }),
];
