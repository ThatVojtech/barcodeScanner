import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

export default {
	preprocess: vitePreprocess(),
	kit: {
		adapter: adapter(),
		// admin from a PC via a hosts-file name (sklad-fithouse.gym -> this Mac): allow its forms
		csrf: { trustedOrigins: ['http://sklad-fithouse.gym:3000', 'http://sklad-fithouse.gym'] }
	}
};
