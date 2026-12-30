import { connect, createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { requireEnv } from '../../src/config/env-file.js';

/**
 * Stands between the API and the test Redis, to make Redis fail without touching the real one:
 * `hang` accepts everything and answers nothing, `stop` refuses connections, `resume` ends either.
 * What was sent during a hang reaches Redis afterwards, as it would if Redis itself had stalled.
 */
export async function startRedisProxy() {
  const target = new URL(requireEnv('REDIS_URL'));
  const sockets = new Set<Socket>();
  let hanging = false;
  let server: Server;

  const listen = (port: number) =>
    new Promise<void>((resolve) => {
      server = createServer((client) => {
        const redis = connect(Number(target.port || 6379), target.hostname);
        for (const [from, to] of [
          [client, redis],
          [redis, client],
        ] as const) {
          sockets.add(from);
          from.on('data', (chunk) => to.write(chunk));
          from.on('end', () => to.end());
          from.on('error', () => to.destroy());
          from.on('close', () => sockets.delete(from));
          if (hanging) from.pause();
        }
      }).listen(port, '127.0.0.1', resolve);
    });
  await listen(0);
  const { port } = server!.address() as AddressInfo;

  const stop = async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    for (const socket of sockets) socket.destroy();
    await closed;
  };
  return {
    url: `redis://127.0.0.1:${port}${target.pathname}`,
    hang() {
      hanging = true;
      for (const socket of sockets) socket.pause();
    },
    stop,
    async resume() {
      hanging = false;
      for (const socket of sockets) socket.resume();
      if (!server.listening) await listen(port);
    },
  };
}
export type RedisProxy = Awaited<ReturnType<typeof startRedisProxy>>;

/** Waits until `check` passes; fails after 5 seconds. */
export async function eventually<T>(check: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
