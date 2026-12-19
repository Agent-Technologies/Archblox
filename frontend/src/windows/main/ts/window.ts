// Set up keyboard shortcuts and add extra commands to neutralino
import { events, window as neuWindow } from '@neutralinojs/lib';
import hotkeys from 'hotkeys-js';
import { shell } from './tools/shell';
import Logger from '@/windows/main/ts/utils/logger';
import { getDesktopEnvironment, isLinux } from './platform';
import { hostShell } from './tools/host';

// Shortcuts like copy, paste, quit, etc... (they are unimplemented by default in NeuJS)
hotkeys.filter = () => true;
hotkeys('ctrl+a,cmd+a', () => {
	document.execCommand('selectAll');
	return false;
});

hotkeys('ctrl+c,cmd+c', () => {
	document.execCommand('copy');
	return false;
});

hotkeys('ctrl+v,cmd+v', () => {
	document.execCommand('paste');
	return false;
});

hotkeys('ctrl+x,cmd+x', () => {
	document.execCommand('copy');
	document.execCommand('cut');
	return false;
});

hotkeys('ctrl+z,cmd+z', () => {
	document.execCommand('undo');
	return false;
});

hotkeys('ctrl+shift+z,cmd+shift+z', () => {
	document.execCommand('redo');
	return false;
});

hotkeys('cmd+q,cmd+w', () => {
	events.broadcast('exitApp');
	return false;
});

hotkeys('cmd+p,ctrl+p', () => {
	events.broadcast('exportSettings');
	return false;
});

hotkeys('cmd+r,ctrl+r', () => {
	events.broadcast('installRoblox');
	return false;
});

async function focusX11Window(pid: number): Promise<boolean> {
	try {
		const list = await hostShell('wmctrl', ['-lp'], { skipStderrCheck: true });
		if (list.exitCode === 0) {
			for (const line of list.stdOut.split('\n')) {
				const columns = line.trim().split(/\s+/);
				if (columns.length >= 3 && Number(columns[2]) === pid) {
					const result = await hostShell('wmctrl', ['-ia', columns[0]], { skipStderrCheck: true });
					if (result.exitCode === 0) return true;
				}
			}
		}
	} catch (err) {
		Logger.debug('wmctrl focus failed:', err);
	}
	try {
		const search = await hostShell('xdotool', ['search', '--pid', String(pid)], { skipStderrCheck: true });
		const windowId = search.stdOut
			.split('\n')
			.map((line) => line.trim())
			.find((line) => line.length > 0);
		if (windowId) {
			const result = await hostShell('xdotool', ['windowactivate', '--sync', windowId], { skipStderrCheck: true });
			if (result.exitCode === 0) return true;
		}
	} catch (err) {
		Logger.debug('xdotool focus failed:', err);
	}
	return false;
}

export async function focusWindow() {
	if (isLinux()) {
		const pid = Number(window.NL_PID);
		try {
			const de = await getDesktopEnvironment();
			if (de === 'hyprland') {
				const result = await hostShell('hyprctl', ['dispatch', 'focuswindow', `pid:${pid}`], {
					skipStderrCheck: true,
				});
				if (result.exitCode === 0) return;
			} else if (de === 'sway') {
				const result = await hostShell('swaymsg', [`[pid=${pid}]`, 'focus'], { skipStderrCheck: true });
				if (result.exitCode === 0) return;
			}
			if (await focusX11Window(pid)) return;
			try {
				await neuWindow.show();
			} catch (err) {
				Logger.debug('Failed to show window while focusing:', err);
			}
		} catch (err) {
			Logger.warn('Could not focus window on Linux:', err);
		}
		return;
	}

	try {
		shell(
			`osascript -e 'tell application "System Events" to set frontmost of every process whose unix id is ${window.NL_PID} to true'`,
			[],
			{ skipStderrCheck: true, completeCommand: true }
		);
	} catch (err) {
		Logger.error(err);
	}
}

export async function setWindowVisibility(state: boolean) {
	if (isLinux()) {
		try {
			if (state) {
				await neuWindow.show();
			} else {
				await neuWindow.hide();
			}
		} catch (err) {
			Logger.error(err);
		}
		return;
	}

	try {
		shell(
			`osascript -e 'tell application "System Events" to set visible of every process whose unix id is ${window.NL_PID} to ${state}'`,
			[],
			{ skipStderrCheck: true, completeCommand: true }
		);
	} catch (err) {
		Logger.error(err);
	}
}
