export interface User {
  id: string;
  name: string;
  age: number;
}

export interface CreateUserInput {
  name: string;
  age: number;
}

export interface UsersStore {
  create(input: CreateUserInput): Promise<User>;
  get(id: string): Promise<User | undefined>;
  list(): Promise<User[]>;
}

export interface BackendCtx {
  db: { users: UsersStore };
}

export function createMemoryCtx(): BackendCtx {
  const users = new Map<string, User>();
  let counter = 0;
  return {
    db: {
      users: {
        create: async (input: CreateUserInput): Promise<User> => {
          counter += 1;
          const user: User = { ...input, id: String(counter) };
          users.set(user.id, user);
          return user;
        },
        get: async (id: string): Promise<User | undefined> => users.get(id),
        list: async (): Promise<User[]> => [...users.values()],
      },
    },
  };
}
