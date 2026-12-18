import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import { personaRoutes } from "./routes/personas.js";
import { authRoutes } from "./routes/auth.js";
import { cartRoutes } from "./routes/cart.js";
import { favoriteRoutes } from "./routes/favorites.js";
import { checkoutRoutes } from "./routes/checkout.js";
import { ConfigError, resolveJwtSecret } from "./config.js";

const app = Fastify({ logger: true });

await app.register(cors, {
  origin: "http://localhost:5173",
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
});
// Compatibility policy: some clients (including older builds of our web client) send
// `Content-Type: application/json` on bodiless DELETEs. Treat an empty JSON body on
// DELETE as "no body"; everything else still goes through Fastify's default
// (prototype-poisoning-safe) JSON parser.
const defaultJsonParser = app.getDefaultJsonParser("error", "error");
app.addContentTypeParser(
  "application/json",
  { parseAs: "string" },
  (request, body: string, done) => {
    if (request.method === "DELETE" && body === "") {
      done(null, undefined);
      return;
    }
    defaultJsonParser(request, body, done);
  },
);
let jwtSecret: string;
try {
  const resolved = resolveJwtSecret();
  jwtSecret = resolved.secret;
  if (resolved.generated) {
    app.log.warn(
      "JWT_SECRET is not set; using a random per-process secret. Tokens become invalid when the API restarts.",
    );
  }
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  console.error(`Configuration error: ${err.message}`);
  process.exit(1);
}
await app.register(jwt, { secret: jwtSecret });

await app.register(personaRoutes);
await app.register(authRoutes);
await app.register(cartRoutes);
await app.register(favoriteRoutes);
await app.register(checkoutRoutes);

app.get("/health", async () => ({ status: "ok" }));

try {
  await app.listen({ port: 3001, host: "0.0.0.0" });
  console.log("API server running on http://localhost:3001");
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
