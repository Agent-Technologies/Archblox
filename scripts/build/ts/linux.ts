import { $ } from 'bun';
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Signale } from 'signale';
import neuConfig from '@root/neutralino.config.json';
import { version } from '@root/package.json';
import { buildViteAndNeu } from './utils';

type LinuxArch = 'x64' | 'arm64' | 'armhf';

function getLinuxArch(): LinuxArch {
	const env = (process.env.BUILD_ARCH || '').toLowerCase();
	if (env === 'arm64' || env === 'aarch64') return 'arm64';
	if (env === 'armhf' || env === 'arm') return 'armhf';
	return 'x64';
}

function neutralinoBinaryName(arch: LinuxArch): string {
	return `${neuConfig.cli.binaryName}-linux_${arch}`;
}

async function main() {
	const logger = new Signale({ scope: 'linux-build' });
	const arch = getLinuxArch();
	const distDir = resolve('dist', `linux_${arch}`);
	const binName = neutralinoBinaryName(arch);
	const neuDistCandidates = [
		resolve('dist', neuConfig.cli.binaryName, binName),
		resolve('dist', neuConfig.cli.binaryName, `neutralino-linux_${arch}`),
	];
	const neuResources = resolve('dist', neuConfig.cli.binaryName, 'resources.neu');

	logger.info(`Building AppleBlox Linux bundle (${arch})`);

	if (!process.argv.includes('--no-clean')) {
		rmSync(resolve('.tmpbuild'), { recursive: true, force: true });
		rmSync(distDir, { recursive: true, force: true });
	}
	mkdirSync(distDir, { recursive: true });

	if (!process.argv.includes('--no-vite')) {
		await buildViteAndNeu(true);
	}

	if (!existsSync(neuResources)) {
		throw new Error(`Missing Neutralino resources: ${neuResources}. Run "bunx @neutralinojs/neu build --release" after downloading Linux binaries.`);
	}
	const neuDistBinary = neuDistCandidates.find((p) => existsSync(p));
	if (!neuDistBinary) {
		throw new Error(
			`Missing Neutralino Linux binary. Looked for: ${neuDistCandidates.join(', ')}. Ensure bin/neutralino-linux_${arch} exists before building.`
		);
	}

	cpSync(neuDistBinary, join(distDir, 'appleblox-bin'), { force: true });
	chmodSync(join(distDir, 'appleblox-bin'), 0o755);
	cpSync(neuResources, join(distDir, 'resources.neu'), { force: true });

	// Bundle runtime sidecar(s)
	const discordRpc = resolve('bin/discordrpc_ablox');
	if (existsSync(discordRpc)) {
		cpSync(discordRpc, join(distDir, 'discordrpc_ablox'), { force: true });
		chmodSync(join(distDir, 'discordrpc_ablox'), 0o755);
	} else {
		logger.warn('bin/discordrpc_ablox not found; Discord RPC will be unavailable in the bundle.');
	}

	// App icon
	const iconSvg = resolve('frontend/src/assets/appleblox.svg');
	const iconPng = resolve('frontend/src/assets/panel/appleblox.png');
	if (existsSync(iconSvg)) {
		cpSync(iconSvg, join(distDir, 'appleblox.svg'), { force: true });
	}
	if (existsSync(iconPng)) {
		cpSync(iconPng, join(distDir, 'appleblox.png'), { force: true });
	}

	// Desktop launcher
	const desktop = `[Desktop Entry]
Type=Application
Version=1.0
Name=AppleBlox
Comment=Roblox launcher for macOS and Linux
Exec=appleblox %U
Icon=org.origaming.AppleBlox
Terminal=false
Categories=Game;Utility;
StartupNotify=true
MimeType=x-scheme-handler/roblox-player;x-scheme-handler/roblox;
`;
	writeFileSync(join(distDir, 'org.origaming.AppleBlox.desktop'), desktop);

	// Convenience launcher script for non-Flatpak installs
	const launcher = `#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd -- "$(dirname -- "\${BASH_SOURCE[0]}")" && pwd)"
export PATH="$HERE:$PATH"
exec "$HERE/appleblox-bin" "$@"
`;
	writeFileSync(join(distDir, 'appleblox'), launcher);
	chmodSync(join(distDir, 'appleblox'), 0o755);

	writeFileSync(join(distDir, 'VERSION'), `${version}\n`);
	logger.success(`Linux bundle ready: ${distDir}`);
}

if (import.meta.main) {
	main().catch((err) => {
		console.error(err);
		process.exit(1);
	});
}
