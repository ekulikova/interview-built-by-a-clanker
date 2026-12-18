import type { FastifyInstance } from "fastify";

// Access-token policy, shared by the routes that issue tokens and the
// middleware that accepts them.

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour

export interface AccessTokenPayload {
  id: string;
  email: string;
}

// Note: @fastify/jwt interprets numeric expiresIn/maxAge as seconds.
export function signAccessToken(app: FastifyInstance, payload: AccessTokenPayload): string {
  return app.jwt.sign(payload, { expiresIn: ACCESS_TOKEN_TTL_SECONDS });
}

// Reject tokens that never expire (no exp) and tokens older than the TTL,
// even if they claim a later exp.
export const ACCESS_TOKEN_VERIFY_OPTIONS = {
  requiredClaims: ["exp", "iat"],
  maxAge: ACCESS_TOKEN_TTL_SECONDS,
};
