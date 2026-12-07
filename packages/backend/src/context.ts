/**
 * 依存の受け渡し（context）の v0 スタブ。
 *
 * ハンドラへの依存は、型付きの context 引数で明示的に渡す。保存先
 * （どの DB を使うか）はまだ決めていないため、ここにあるのは
 * メモリ上の仮実装だけである。ハンドラは ctx の型（BackendCtx）
 * にだけ依存し、実装の差し替えはこのファイルの外に漏れない。
 *
 * このファイルはパッケージの公開面（index）には出さない：同梱の
 * 例・ベンチ・テストが内部経路（src/context.ts の直接 import）で
 * 使うためだけの仮置き場である。
 */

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

/** エンドポイントが受け取る依存の型。v0 では users の置き場だけ。 */
export interface BackendCtx {
  db: { users: UsersStore };
}

/** メモリ上の仮実装。id は "1" から始まる連番（仮実装の割り切り）。 */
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
