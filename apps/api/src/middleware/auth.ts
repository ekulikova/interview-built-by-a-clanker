import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { ACCESS_TOKEN_VERIFY_OPTIONS } from "../auth/token.js";

// Protected routes read the caller's id from request.user, which is only
// populated by jwtVerify(). Verification must therefore always run, and it
// enforces the access-token expiry policy (see auth/token.ts).
export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    await request.jwtVerify(ACCESS_TOKEN_VERIFY_OPTIONS);
  } catch {
    return reply.status(401).send({ error: "Unauthorized" });
  }
}

export function registerAuthHook(app: FastifyInstance) {
  app.decorate("authenticate", authenticate);
}
