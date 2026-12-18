// Test-only preload: lets a test start the real API entrypoint (src/index.ts)
// without touching the developer's port. The entrypoint listens on a fixed
// port; this redirects that listen call to LISTEN_PORT_OVERRIDE (default 0,
// meaning "any free port"). The actual address is read from the server log.
import net from "node:net";

const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function listen(...args) {
  const [options] = args;
  if (options && typeof options === "object" && "port" in options) {
    args[0] = { ...options, port: Number(process.env.LISTEN_PORT_OVERRIDE ?? 0) };
  }
  return originalListen.apply(this, args);
};
