export type NoteTag = "field" | "garden" | "weather";

export interface Note {
  body: string;
  id: string;
  pinned: boolean;
  tag: NoteTag;
  title: string;
}

export interface AppCtx {
  apiKey: string;
  nextId: number;
  notes: Note[];
}

export const seedNotes: Note[] = [
  {
    body: "Frost on the north fence before sunrise.",
    id: "note-1",
    pinned: true,
    tag: "weather",
    title: "First frost",
  },
  {
    body: "The hedge row is loud with sparrows.",
    id: "note-2",
    pinned: false,
    tag: "field",
    title: "Hedge sparrows",
  },
  {
    body: "Kale survived the cold snap.",
    id: "note-3",
    pinned: false,
    tag: "garden",
    title: "Kale check",
  },
];

export function createCtx(apiKey: string): AppCtx {
  return { apiKey, nextId: seedNotes.length + 1, notes: seedNotes.map((note) => ({ ...note })) };
}

export interface NoteFilter {
  pinned?: boolean;
  q?: string;
  tag?: NoteTag;
}

export function filterNotes(notes: Note[], filter: NoteFilter): Note[] {
  return notes.filter((note) => {
    if (filter.tag !== undefined && note.tag !== filter.tag) {
      return false;
    }
    if (filter.pinned !== undefined && note.pinned !== filter.pinned) {
      return false;
    }
    if (
      filter.q !== undefined &&
      !`${note.title} ${note.body}`.toLowerCase().includes(filter.q.toLowerCase())
    ) {
      return false;
    }
    return true;
  });
}
