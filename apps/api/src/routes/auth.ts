import type { FastifyInstance } from "fastify";
import { registerSchema, loginSchema, type AuthResponse } from "@acme/shared";
import { db } from "../db.js";
import { authenticate } from "../middleware/auth.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { signAccessToken } from "../auth/token.js";

let userCounter = 0;

// Verified against when the email is unknown, so a login attempt costs the
// same whether or not the account exists (no timing-based email probing).
let unknownUserHash: Promise<string> | undefined;
function hashForUnknownUser(): Promise<string> {
  unknownUserHash ??= hashPassword("unknown-user-placeholder");
  return unknownUserHash;
}

export async function authRoutes(app: FastifyInstance) {
  // Compute the placeholder up front so the first unknown-email login is not
  // slower than later ones.
  await hashForUnknownUser();

  app.post("/auth/register", async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const { username, email, password } = parsed.data;

    if (db.users.getByEmail(email)) {
      return reply.status(409).send({ error: "Email already registered" });
    }

    const passwordHash = await hashPassword(password);
    // Re-check after the async hash: a concurrent request may have registered
    // the same email meanwhile.
    if (db.users.getByEmail(email)) {
      return reply.status(409).send({ error: "Email already registered" });
    }
    const id = `user-${++userCounter}`;
    const user = db.users.create({
      id,
      username,
      email,
      passwordHash,
    });

    const token = signAccessToken(app, { id: user.id, email: user.email });
    const response: AuthResponse = {
      token,
      user: { id: user.id, username: user.username, email: user.email },
    };

    return reply.status(201).send(response);
  });

  app.post("/auth/login", async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }

    const { email, password } = parsed.data;
    const user = db.users.getByEmail(email);
    const passwordMatches = await verifyPassword(
      password,
      user ? user.passwordHash : await hashForUnknownUser(),
    );

    if (!user || !passwordMatches) {
      return reply.status(401).send({ error: "Invalid email or password" });
    }

    const token = signAccessToken(app, { id: user.id, email: user.email });
    const response: AuthResponse = {
      token,
      user: { id: user.id, username: user.username, email: user.email },
    };

    return response;
  });

  app.get(
    "/auth/me",
    { preHandler: [authenticate] },
    async (request, reply) => {
      const payload = request.user as { id: string; email: string };
      const user = db.users.getById(payload.id);
      if (!user) {
        return reply.status(404).send({ error: "User not found" });
      }
      return { id: user.id, username: user.username, email: user.email };
    }
  );
}
