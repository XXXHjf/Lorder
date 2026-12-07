import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, isAbsolute, relative, resolve } from 'node:path';
import { writeCompiledOutputs } from '../compiler/index.js';
import { compileConfig } from '../compiler/compile.js';
import { loadConfigFile, resolveConfigPath, saveConfigFile } from '../config/io.js';
import { createDefaultConfig, DELEGATION_PRESETS, MODEL_PRESETS } from '../config/presets.js';
import { validateConfig, type LorderConfig } from '../config/schema.js';
import { runDoctor } from '../runner/doctor.js';
import { isMissingPath } from '../runner/process.js';

export interface UiServerOptions {
  host?: string;
  port?: number;
  configPath?: string;
  outDir?: string;
  cwd?: string;
  webDistDir?: string;
}

export interface UiServerHandle {
  server: Server;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

const MAX_BODY_BYTES = 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

class HttpRequestError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
  }
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpRequestError(413, 'Request body exceeds 1 MiB limit.');
    }
    chunks.push(buffer);
  }

  return Buffer.concat(chunks).toString('utf8');
}

async function readJsonBody(req: IncomingMessage, allowEmpty = false): Promise<unknown> {
  const raw = (await readRawBody(req)).trim();
  if (!raw) {
    if (allowEmpty) return undefined;
    throw new HttpRequestError(400, 'Request body must contain JSON.');
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpRequestError(400, 'Invalid JSON body.');
  }
}

async function readCurrentConfig(configPath: string): Promise<{ config: LorderConfig; exists: boolean }> {
  try {
    const config = await loadConfigFile(configPath);
    return { config, exists: true };
  } catch (error) {
    if (error instanceof Error && isMissingPath(error.cause)) {
      return { config: createDefaultConfig(), exists: false };
    }
    throw error;
  }
}

function isWithinDirectory(baseDir: string, candidate: string): boolean {
  const rel = relative(baseDir, candidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  webDistDir: string,
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { error: 'Malformed URL path.' });
    return;
  }

  const trimmed = decoded.replace(/^\/+/, '');
  const candidate = resolve(webDistDir, trimmed || 'index.html');
  if (!isWithinDirectory(webDistDir, candidate)) {
    sendJson(res, 403, { error: 'Forbidden.' });
    return;
  }

  let filePath = candidate;
  const info = await stat(filePath).catch(() => undefined);
  if (info?.isDirectory()) {
    filePath = resolve(filePath, 'index.html');
  } else if (!info?.isFile()) {
    if (extname(trimmed)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    filePath = resolve(webDistDir, 'index.html');
  }

  let content: Buffer;
  try {
    content = await readFile(filePath);
  } catch (error) {
    if (isMissingPath(error)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Web UI build not found. Run npm run build first.');
      return;
    }
    throw error;
  }

  const mime = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': content.length,
  });
  res.end(req.method === 'HEAD' ? undefined : content);
}

/**
 * Starts the local HTTP server that serves the bilingual web console and JSON config/compiler/doctor APIs.
 */
export async function startUiServer(options: UiServerOptions = {}): Promise<UiServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 3855;
  const cwd = options.cwd ?? process.cwd();
  const configPath = resolveConfigPath(options.configPath, cwd);
  const webDistDir = resolve(options.webDistDir ?? resolve(import.meta.dirname, '..', 'web'));

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `${host}:${requestedPort}`}`);
      const { pathname } = url;

      if (pathname === '/api/config' && req.method === 'GET') {
        const { config, exists } = await readCurrentConfig(configPath);
        sendJson(res, 200, {
          config,
          configPath,
          exists,
          presets: DELEGATION_PRESETS,
          modelPresets: MODEL_PRESETS,
        });
        return;
      }

      if (pathname === '/api/config' && req.method === 'PUT') {
        const body = await readJsonBody(req);
        const result = validateConfig(body);
        if (!result.ok) {
          sendJson(res, 400, { error: 'Invalid Lorder config.', issues: result.issues });
          return;
        }
        const saved = await saveConfigFile(configPath, result.config);
        sendJson(res, 200, { config: saved, configPath, saved: true });
        return;
      }

      if (pathname === '/api/preview' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = validateConfig(body);
        if (!result.ok) {
          sendJson(res, 400, { error: 'Invalid Lorder config.', issues: result.issues });
          return;
        }
        sendJson(res, 200, { files: compileConfig(result.config) });
        return;
      }

      if (pathname === '/api/compile' && req.method === 'POST') {
        const body = await readJsonBody(req, true);
        let activeConfig: LorderConfig;
        if (body !== undefined) {
          const result = validateConfig(body);
          if (!result.ok) {
            sendJson(res, 400, { error: 'Invalid Lorder config.', issues: result.issues });
            return;
          }
          activeConfig = await saveConfigFile(configPath, result.config);
        } else {
          activeConfig = (await readCurrentConfig(configPath)).config;
        }
        const targetDir = options.outDir ?? activeConfig.export.outDir;
        const files = await writeCompiledOutputs(activeConfig, targetDir, cwd);
        sendJson(res, 200, {
          config: activeConfig,
          outDir: resolve(cwd, targetDir),
          files,
        });
        return;
      }

      if (pathname === '/api/doctor' && req.method === 'GET') {
        const { config } = await readCurrentConfig(configPath);
        const report = await runDoctor(config);
        sendJson(res, 200, report);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: 'Not found.' });
        return;
      }

      await serveStatic(req, res, pathname, webDistDir);
    } catch (error) {
      if (error instanceof HttpRequestError) {
        sendJson(res, error.statusCode, { error: error.message });
        return;
      }
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(requestedPort, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : requestedPort;
  const formattedHost = host.includes(':') ? `[${host}]` : host;
  const url = `http://${formattedHost}:${actualPort}`;

  return {
    server,
    host,
    port: actualPort,
    url,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        server.close((error) => {
          if (error) rejectClose(error);
          else resolveClose();
        });
      }),
  };
}
