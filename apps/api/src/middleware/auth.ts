import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";

// Protected routes read the caller's id from request.user, which is only
// populated by jwtVerify(). Verification must therefore always run.
export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({ error: "Unauthorized" });
  }
}

export function registerAuthHook(app: FastifyInstance) {
  app.decorate("authenticate", authenticate);
}
