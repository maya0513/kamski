export interface SecretSpec {
  developmentDefault: string;
  name: string;
  previousName?: string;
}

function processEnv(): Record<string, string | undefined> | undefined {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
}

function envValue(env: unknown, name: string): string | undefined {
  if (typeof env !== "object" || env === null) {
    return undefined;
  }
  const value = (env as Record<string, unknown>)[name];
  return typeof value === "string" && value !== "" ? value : undefined;
}

export interface EnvLookup {
  production: boolean;
  value: string | undefined;
}

export function lookupEnv(name: string, env: unknown): EnvLookup {
  if (env !== undefined) {
    return { production: true, value: envValue(env, name) };
  }
  const source = processEnv();
  return { production: source?.NODE_ENV === "production", value: envValue(source, name) };
}

export function resolveSecret(spec: SecretSpec, env: unknown): string {
  const { production, value } = lookupEnv(spec.name, env);
  if (value === undefined && production) {
    throw new Error(`${spec.name} must be set in production`);
  }
  const secret = value ?? spec.developmentDefault;
  if (new TextEncoder().encode(secret).length < 32) {
    throw new Error(`${spec.name} must be at least 32 bytes`);
  }
  return secret;
}

export function resolvePreviousSecrets(spec: SecretSpec, env: unknown): string[] {
  if (spec.previousName === undefined) {
    return [];
  }
  const { value } = lookupEnv(spec.previousName, env);
  if (value === undefined) {
    return [];
  }
  if (new TextEncoder().encode(value).length < 32) {
    throw new Error(`${spec.previousName} must be at least 32 bytes`);
  }
  return [value];
}
