import { randomBytes } from "node:crypto";

export const MIN_JWT_SECRET_LENGTH = 32;

export class ConfigError extends Error {}

export interface JwtSecretResolution {
  secret: string;
  /** True when no JWT_SECRET was configured and a per-process secret was generated. */
  generated: boolean;
}

/**
 * JWT signing secret from the environment.
 * - JWT_SECRET set: must be at least MIN_JWT_SECRET_LENGTH characters.
 * - Unset in production: refuse to start.
 * - Unset elsewhere: generate a random per-process secret. Users live in memory
 *   and are lost on restart anyway, so invalidating tokens on restart loses nothing.
 */
export function resolveJwtSecret(env: NodeJS.ProcessEnv = process.env): JwtSecretResolution {
  const configured = env.JWT_SECRET;
  if (configured !== undefined && configured !== "") {
    if (configured.length < MIN_JWT_SECRET_LENGTH) {
      throw new ConfigError(
        `JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long.`,
      );
    }
    return { secret: configured, generated: false };
  }
  if (env.NODE_ENV === "production") {
    throw new ConfigError("JWT_SECRET must be set when NODE_ENV=production.");
  }
  return { secret: randomBytes(32).toString("base64url"), generated: true };
}
