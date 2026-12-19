<script lang="ts">
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Input } from '$lib/components/ui/input';
	import Button from '$lib/components/ui/button/button.svelte';
	import { app, clipboard, events, os } from '@neutralinojs/lib';
	import { version } from '@root/package.json';
	import { ClipboardCopy, ExternalLink, FileArchive, FolderCog, FolderOpen, Trash2 } from 'lucide-svelte';
	import path from 'path-browserify';
	import { getContext, onMount, onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { SettingsPanelBuilder, getConfigPath } from '../components/settings';
	import Panel from '../components/settings/panel.svelte';
	import Roblox from '../ts/roblox';
	import { shell } from '../ts/tools/shell';
	import shellFS from '../ts/tools/shellfs';
	import { removeAllAccounts } from '../ts/roblox/accounts';
	import { getDataDir, getHomeDir, getLogsDir } from '../ts/utils/paths';
	import Logger from '@/windows/main/ts/utils/logger';
	import { collectDebugReport, formatDebugReportAsText } from '../ts/utils/debug';
	import { isLinux, getSoberRootDir } from '../ts/platform';
	import { hostShell } from '../ts/tools/host';

	const { getCurrentPage } = getContext('pageData') as { getCurrentPage: () => string };

	export let render = true;

	let exportSettingsPopup = false;
	let resetStep1Open = false;
	let resetStep2Open = false;
	let resetConfirmText = '';

	async function performFullReset() {
		resetStep2Open = false;
		resetConfirmText = '';

		try {
			toast.info('Resetting AppleBlox...', { duration: 3000 });

			// 1. Delete keychain credentials
			try {
				await removeAllAccounts();
			} catch (err) {
				// Keychain may not have an entry - that's fine
			}

			// 2. Delete application data directory
			try {
				const dataDir = await getDataDir();
				if (await shellFS.exists(dataDir)) {
					await shellFS.remove(dataDir);
				}
			} catch (err) {
				// Directory may not exist - that's fine
			}

			// 3. Quit the app immediately to avoid errors from missing directories
			app.exit();
		} catch (error) {
			toast.error('Reset failed. Some data may not have been removed.');
		}
	}

	// Had to do this because of a bug I couldn't fix
	function handleExportSettings() {
		if (getCurrentPage() === 'misc') return;
		exportSettingsPopup = true;
	}
	onMount(() => {
		events.on('exportSettings', handleExportSettings);
	});
	onDestroy(() => {
		events.off('exportSettings', handleExportSettings);
	});

	async function exportSettings() {
		exportSettingsPopup = false;
		const formattedDate = new Date()
			.toLocaleString('en-GB', {
				year: 'numeric',
				month: '2-digit',
				day: '2-digit',
				hour: '2-digit',
				minute: '2-digit',
				second: '2-digit',
				hour12: false,
			})
			.replace(/(\d+)\/(\d+)\/(\d+), (\d+):(\d+):(\d+)/, '$1-$2-$3_$4-$5-$6');
		const archivePath = path.join(await getHomeDir(), `abloxconfig-${version}-${formattedDate}.zip`);
		if (await shellFS.exists(archivePath)) {
			await shellFS.remove(archivePath);
		}

		const stagingDir = await shellFS.createTempDir({ baseDir: '/tmp', prefix: 'ablox-export.XXXXXX' });
		try {
			const configDir = await getConfigPath();
			const dataDir = await getDataDir();
			const logsDir = await getLogsDir();

			if (await shellFS.exists(configDir)) {
				await shellFS.copy(configDir, path.join(stagingDir, 'config'), true);
			}
			if (await shellFS.exists(path.join(dataDir, 'theme.css'))) {
				await shellFS.copy(path.join(dataDir, 'theme.css'), path.join(stagingDir, 'theme.css'));
			}
			if (await shellFS.exists(logsDir)) {
				const logList = await shell('ls -1tr', [logsDir], { skipStderrCheck: true });
				const lastTenLogs = logList.stdOut
					.split('\n')
					.map((f) => f.trim())
					.filter((f) => f.length > 0)
					.slice(-10);
				await shellFS.createDirectory(path.join(stagingDir, 'logs'));
				for (const file of lastTenLogs) {
					const src = path.join(logsDir, file);
					if (await shellFS.exists(src)) {
						await shellFS.copy(src, path.join(stagingDir, 'logs', file));
					}
				}
			}

			try {
				const report = await collectDebugReport();
				await shellFS.writeFile(path.join(stagingDir, 'summary.txt'), formatDebugReportAsText(report));
			} catch (err) {
				Logger.warn('Could not generate debug summary for export:', err);
			}

			if (isLinux()) {
				const pythonZip = await hostShell(
					'python3',
					['-c', "import os,sys,zipfile\nroot=sys.argv[1]; out=sys.argv[2]\nwith zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:\n  for base,_,files in os.walk(root):\n    for f in files:\n      p=os.path.join(base,f); z.write(p, os.path.relpath(p, root))", stagingDir, archivePath],
					{ skipStderrCheck: true }
				);
				if (pythonZip.exitCode !== 0) {
					await hostShell('sh', ['-c', `cd "$1" && bsdtar -a -cf "$2" .`, 'sh', stagingDir, archivePath], { skipStderrCheck: true });
				}
			} else {
				const filesToZip = (await shellFS.listDirectory(stagingDir)).filter((f) => f && f !== '.' && f !== '..');
				await shellFS.zip(archivePath, filesToZip, { recursive: true, cwd: stagingDir });
			}

			toast.success('Your debug bundle has been exported.', { duration: 3000 });
			await shellFS.open(archivePath, { reveal: true });
		} finally {
			try {
				await shellFS.remove(stagingDir);
			} catch {}
		}
	}

	async function buttonClicked(e: CustomEvent) {
		const { id } = e.detail;
		switch (id) {
			case 'open_logs': {
				const logPath = await getLogsDir();
				if (!(await shellFS.exists(logPath))) {
					toast.error("The logs folder doesn't seem to exist.");
					return;
				}
				shellFS.open(logPath);
				break;
			}
			case 'open_folder':
				shellFS.open(await getDataDir());
				break;
			case 'open_roblox_folder':
				if (Roblox.path) {
					const target = isLinux() ? await getSoberRootDir() : path.join(Roblox.path, 'Contents');
					shellFS.open(target);
				} else {
					toast.error(isLinux() ? 'Sober installation path not found.' : 'Roblox installation path not found.');
				}
				break;
			case 'copy_debug_report':
				try {
					const report = await collectDebugReport();
					const text = formatDebugReportAsText(report);
					await clipboard.writeText(text);
					toast.success('Debug report copied to clipboard');
				} catch (err) {
					Logger.error('Failed to copy debug report:', err);
					toast.error('Failed to generate debug report');
				}
				break;
			case 'open_docs':
				os.open('https://docs.appleblox.com');
				break;
			case 'export_config':
				exportSettingsPopup = true;
				break;
			case 'reset_all':
				resetStep1Open = true;
				break;
		}
	}

	const panel = new SettingsPanelBuilder()
		.setName('System')
		.setDescription('System integration and debugging options')
		.setId('misc')
		.addCategory((category) =>
			category
				.setName('Settings')
				.setDescription('System preferences and debugging tools')
				.setId('advanced')
				.addSwitch({
					label: 'Notification Sounds',
					description: 'Enable sound for all AppleBlox notifications',
					id: 'notify_all',
					default: false,
				})
				.addSwitch({
					label: 'Use alternative notifications',
					description:
						"Use AppleScript to show AppleBlox's notification. Less detailed, but may work better for some people.",
					id: 'alternative_notifications',
					default: false,
				})
				.addSwitch({
					label: 'Allow fixed loading times',
					description:
						'Set a minimal time for loading steps during Roblox launching. That way, you can better see the bootstrapper.',
					id: 'allow_fixed_loading_times',
					default: true,
				})
				.addButton({
					label: 'View Logs',
					description: isLinux() ? 'Open the logs folder' : 'Open the logs folder in Finder',
					id: 'open_logs',
					variant: 'default',
					icon: { component: FolderOpen },
				})
				.addButton({
					label: 'Copy Debug Report',
					description: 'Copy a structured debug report to the clipboard',
					id: 'copy_debug_report',
					variant: 'default',
					icon: { component: ClipboardCopy },
				})
				.addButton({
					label: 'Export Debug Bundle',
					description: 'Save your logs, configuration, and debug summary as an archive',
					id: 'export_config',
					variant: 'secondary',
					icon: { component: FileArchive },
				})
				.addButton({
					label: 'Documentation',
					description: 'Open the AppleBlox documentation website',
					id: 'open_docs',
					variant: 'outline',
					icon: { component: ExternalLink },
				})
				.addButton({
					label: 'AppleBlox Folder',
					description: 'Open AppleBlox application data folder',
					id: 'open_folder',
					variant: 'outline',
					icon: {
						component: FolderCog,
					},
				})
				.addButton({
					label: isLinux() ? 'Sober Folder' : 'Roblox Folder',
					description: isLinux() ? 'Open Sober Flatpak data folder' : 'Open Roblox.app installation folder',
					id: 'open_roblox_folder',
					variant: 'outline',
					icon: {
						component: FolderOpen,
					},
				})
				.addButton({
					label: 'Reset AppleBlox',
					description: 'Remove all app data including keychain, settings, mods, and cache',
					id: 'reset_all',
					variant: 'destructive',
					icon: { component: Trash2 },
				})
		)
		.build();
</script>

<Panel {panel} on:button={buttonClicked} {render} />

<!-- Export Settings Dialog -->
<AlertDialog.Root bind:open={exportSettingsPopup}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Export settings?</AlertDialog.Title>
			<AlertDialog.Description
				>You should only provide your settings when asked to in the AppleBlox Discord server or inside a GitHub issue.
				This option should only be used to get support, and not anything else.</AlertDialog.Description
			>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action on:click={exportSettings}>Export</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<!-- Reset Step 1: Warning -->
<AlertDialog.Root bind:open={resetStep1Open}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title class="text-destructive">Reset AppleBlox?</AlertDialog.Title>
			<AlertDialog.Description>
				<p class="mb-3">This will permanently delete <strong>all</strong> AppleBlox data:</p>
				<ul class="list-disc list-inside space-y-1 text-sm text-muted-foreground mb-3">
					<li>{isLinux() ? 'Roblox cookies from secure storage' : 'Roblox cookie from the macOS Keychain'}</li>
					<li>All settings and configuration</li>
					<li>Installed mods and mod backups</li>
					<li>Game history and cache</li>
					<li>Logs and theme data</li>
				</ul>
				<p class="font-medium text-destructive">This action cannot be undone.</p>
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action
				class="bg-destructive text-destructive-foreground hover:bg-destructive/90"
				on:click={() => {
					resetStep1Open = false;
					resetConfirmText = '';
					resetStep2Open = true;
				}}
			>
				Continue
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<!-- Reset Step 2: Type RESET to confirm -->
<AlertDialog.Root bind:open={resetStep2Open}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title class="text-destructive">Final Confirmation</AlertDialog.Title>
			<AlertDialog.Description>
				<p class="mb-4">Type <code class="px-1.5 py-0.5 rounded bg-muted font-mono font-bold">RESET</code> below to confirm you want to erase all AppleBlox data.</p>
				<Input
					bind:value={resetConfirmText}
					placeholder="Type RESET to confirm"
					class="font-mono"
				/>
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel on:click={() => (resetConfirmText = '')}>Cancel</AlertDialog.Cancel>
			<Button
				variant="destructive"
				disabled={resetConfirmText !== 'RESET'}
				on:click={performFullReset}
			>
				Erase Everything
			</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
