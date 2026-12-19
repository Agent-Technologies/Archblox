import type { Subprocess } from 'bun';
import { $, sleep } from 'bun';
import { chmodSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';

interface ServerInfo {
	process: Subprocess;
	port: number;
	url: string;
}

async function findAvailablePort(preferredPort: number, maxRetries = 10): Promise<number> {
	for (let i = 0; i < maxRetries; i++) {
		const portToTest = preferredPort + i;
		if (await isPortAvailable(portToTest)) {
			return portToTest;
		}
	}
	throw new Error(`No available port found starting from ${preferredPort}`);
}

function isPortAvailable(port: number): Promise<boolean> {
	return new Promise((resolvePromise) => {
		const server = createServer();
		server.once('error', () => resolvePromise(false));
		server.once('listening', () => {
			server.close();
			resolvePromise(true);
		});
		server.listen(port);
	});
}

async function startViteServer(port: number): Promise<ServerInfo> {
	console.log(`Starting Vite server on port ${port}...`);
	const proc = Bun.spawn(['bun', 'run', 'vite:dev', '--port', port.toString(), '--strictPort'], {
		stdio: ['inherit', 'pipe', 'inherit'],
		env: {
			...process.env,
			FORCE_COLOR: '1',
		},
	});

	const url = `http://localhost:${port}`;
	proc.stdout?.pipeTo(
		new WritableStream({
			write(chunk) {
				process.stdout.write(chunk);
			},
		})
	);
	await sleep(2000);
	return { process: proc, port, url };
}

async function ensureLinuxBinary() {
	const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
	const name = `appleblox-linux_${arch}`;
	const dest = resolve('bin', name);
	if (existsSync(dest)) return dest;
	const extracted = resolve('/tmp/neu/extracted', `neutralino-linux_${arch}`);
	if (existsSync(extracted)) {
		await $`cp ${extracted} ${dest}`;
		chmodSync(dest, 0o755);
		return dest;
	}
	throw new Error(`Missing Linux Neutralino binary at ${dest}. Download Neutralino v6.3.0 linux binary first.`);
}

async function runDev() {
	const preferredPort = parseInt(process.env.VITE_PORT || '5173');
	const port = await findAvailablePort(preferredPort);
	if (port !== preferredPort) {
		console.log(`Port ${preferredPort} is in use, using port ${port} instead`);
	}

	const binaryPath = await ensureLinuxBinary();
	chmodSync(binaryPath, 0o755);
	try { chmodSync(resolve('bin/discordrpc_ablox'), 0o755); } catch {}

	const vite = await startViteServer(port);

	try {
		await $`WEBKIT_DISABLE_DMABUF_RENDERER=1 ${binaryPath} --path=. --window-enable-inspector --url=${vite.url}/ -- --mode=dev --neutralino-dev`.env({
			...process.env,
			VITE_DEV_PORT: port.toString(),
		});
	} finally {
		vite.process.kill();
	}
}

if (import.meta.main) {
	runDev().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
