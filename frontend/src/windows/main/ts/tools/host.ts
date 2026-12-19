import { isFlatpakSandbox } from '../platform';
import { shell, spawn, type ExecuteOptions, type SpawnEventEmitter, type SpawnOptions } from './shell';

export interface HostCommand {
	command: string;
	args: (string | number)[];
}

/**
 * Resolves a command so it runs on the host when AppleBlox is sandboxed by Flatpak.
 * Commands like flatpak, xdg-mime, notify-send and unzip must target the host session.
 */
export async function hostCommand(command: string, args: (string | number)[] = []): Promise<HostCommand> {
	if (await isFlatpakSandbox()) {
		return { command: 'flatpak-spawn', args: ['--host', command, ...args] };
	}
	return { command, args };
}

export async function hostShell(
	command: string,
	args: (string | number)[] = [],
	options: ExecuteOptions = {}
): Promise<Awaited<ReturnType<typeof shell>>> {
	const spec = await hostCommand(command, args);
	return shell(spec.command, spec.args, options);
}

export async function hostSpawn(
	command: string,
	args: (string | number)[] = [],
	options: SpawnOptions = {}
): Promise<SpawnEventEmitter> {
	const spec = await hostCommand(command, args);
	return spawn(spec.command, spec.args, options);
}

/** Builds a shell-quoted complete command string for host execution. */
export async function buildHostCommandString(command: string, args: (string | number)[] = []): Promise<string> {
	const spec = await hostCommand(command, args);
	const quote = (value: string | number) => `'${String(value).replace(/'/g, "'\\''")}'`;
	return [spec.command, ...spec.args].map(quote).join(' ');
}
