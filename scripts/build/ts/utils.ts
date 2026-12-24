import { $ } from 'bun';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Signale } from 'signale';

export async function buildViteAndNeu(buildVite = true) {
	const log = new Signale({ interactive: true, scope: 'vite-neutralino' });

	if (buildVite) {
		log.await('Building with Vite');
		await $`rm -rf ${resolve('frontend/dist')}`;
		try {
			await $`bunx vite build`;
		} catch (err) {
			log.fatal('A vite error occurred:');
			log.fatal(err as any);
			process.exit(1);
		}
		if (!existsSync(resolve('frontend/dist'))) {
			log.fatal('Vite build completed but frontend/dist was not produced');
			process.exit(1);
		}
	}

	log.await('Building with Neutralino');
	try {
		await $`bunx neu build`;
	} catch (err) {
		log.fatal('Neutralino build failed:');
		log.fatal(err as any);
		process.exit(1);
	}
	log.complete('Neutralino build completed');
}
