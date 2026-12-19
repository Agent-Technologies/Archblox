import { toast } from 'svelte-sonner';
import { getValue } from '../../components/settings';
import { libraryPath } from '../libraries';
import { shell } from '../tools/shell';
import Logger from '@/windows/main/ts/utils/logger';
import { APP_DESKTOP_ID, SOBER_DESKTOP_ID, isLinux } from '../platform';
import { hostShell } from '../tools/host';

function getUrlschemeBinary(): string {
	return libraryPath('urlscheme');
}

async function setUrlscheme(
	uri: string,
	bundleId: string
): Promise<{ toggled: true } | { toggled: false; stdErr: string; stdOut: string }> {
	const command = await shell(getUrlschemeBinary(), ['set', uri, bundleId], { skipStderrCheck: true });
	if (!command.stdOut.includes('Successfully') && !command.stdErr.includes('Successfully')) {
		return { toggled: false, stdErr: command.stdErr, stdOut: command.stdOut };
	}
	return { toggled: true };
}

async function linuxQueryDefault(scheme: string): Promise<string> {
	const result = await hostShell('xdg-mime', ['query', 'default', `x-scheme-handler/${scheme}`], {
		skipStderrCheck: true,
	});
	return result.exitCode === 0 ? result.stdOut.trim() : '';
}

async function linuxSetDefault(scheme: string, desktopId: string): Promise<boolean> {
	try {
		const result = await hostShell('xdg-mime', ['default', desktopId, `x-scheme-handler/${scheme}`], {
			skipStderrCheck: true,
		});
		return result.exitCode === 0;
	} catch (err) {
		Logger.error(`Failed to set ${scheme} handler to ${desktopId}:`, err);
		return false;
	}
}

export class RobloxDelegate {
	/** Checks if the app is already redirected */
	static async check(retoggle = false) {
		if (isLinux()) {
			const playerDefault = await linuxQueryDefault('roblox-player');
			const appDefault = await linuxQueryDefault('roblox');
			const toggled = playerDefault === APP_DESKTOP_ID && appDefault === APP_DESKTOP_ID;
			if (!toggled && retoggle && (await getValue<boolean>('roblox.behavior.delegate')) === true) {
				await this.toggle(true);
				return true;
			} else if (toggled && retoggle && (await getValue<boolean>('roblox.behavior.delegate')) === false) {
				await this.toggle(false);
				return false;
			}
			return toggled;
		}
		// If it's not active but toggled in settings, retoggle.
		const cmd = await shell(getUrlschemeBinary(), ['check', 'roblox-player', 'ch.origaming.appleblox'], { skipStderrCheck: true });
		const toggled = cmd.stdOut.includes('true') || cmd.stdErr.includes('true');
		if (!toggled && retoggle && (await getValue<boolean>('roblox.behavior.delegate')) === true) {
			await this.toggle(true);
			return true;
		} else if (toggled && retoggle && (await getValue<boolean>('roblox.behavior.delegate')) === false) {
			await this.toggle(false);
			return false;
		}
		return toggled;
	}

	/** Enable/disable delegation */
	static async toggle(delegate: boolean) {
		if (isLinux()) {
			const target = delegate ? APP_DESKTOP_ID : SOBER_DESKTOP_ID;
			const playerToggled = await linuxSetDefault('roblox-player', target);
			const appToggled = await linuxSetDefault('roblox', target);
			if (!playerToggled || !appToggled) {
				toast.error("Couldn't set Roblox's URI handler");
				Logger.error("Couldn't set Roblox URI handlers on Linux:", {
					target,
					app: appToggled,
					player: playerToggled,
				});
			} else {
				Logger.info(`Set Roblox URI handlers to ${target}`);
			}
			return;
		}

		if (delegate) {
			const toggledPlayer = await setUrlscheme('roblox-player', 'ch.origaming.appleblox');
			const toggleApp = await setUrlscheme('roblox', 'ch.origaming.appleblox');
			if (!toggledPlayer.toggled || !toggleApp.toggled) {
				toast.error("Couldn't set Roblox's URI");
				Logger.error("Couldn't set Roblox's URI:", { app: toggleApp, player: toggledPlayer });
			}
		} else {
			const toggledPlayer = await setUrlscheme('roblox-player', 'com.roblox.RobloxPlayer');
			const toggleApp = await setUrlscheme('roblox', 'com.roblox.RobloxPlayer');
			if (!toggledPlayer.toggled || !toggleApp.toggled) {
				toast.error("Couldn't set Roblox's URI");
				Logger.error("Couldn't set Roblox's URI:", { app: toggleApp, player: toggledPlayer });
			}
		}
	}
}
