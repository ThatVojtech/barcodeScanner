<script lang="ts">
	/** Fitko: tap a member's card anywhere in the app; here also typing the card number by hand */
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';

	let manual = $state('');
	let nfc = $state<'yes' | 'off' | 'browser'>('browser');

	onMount(() => {
		const app = (window as unknown as { WmsApp?: { hasNfc?: () => boolean } }).WmsApp;
		if (app?.hasNfc) nfc = app.hasNfc() ? 'yes' : 'off';
	});

	function submit(e: Event) {
		e.preventDefault();
		const hex = manual.trim().toLowerCase().replace(/[^0-9a-f]/g, '');
		manual = '';
		if (hex.length >= 8) window.dispatchEvent(new CustomEvent('wms-nfc', { detail: { uid: hex } }));
	}

	useBarcodeScanner({ onScan: () => {}, onKey: (k) => k === '0' && goto('/') });
</script>

<div class="flex flex-1 flex-col items-center justify-center gap-5 p-6 text-center">
	<a href="/" class="btn absolute top-12 left-2 bg-gray-800 px-3 py-1.5">←</a>
	<div class="animate-pulse text-7xl">📶</div>
	<div class="text-3xl font-black">Přilož kartu člena</div>
	<div class="text-sm text-gray-400">Funguje kdekoli v aplikaci – ve skladu, v pokladně i tady.</div>
	{#if nfc === 'off'}
		<div class="rounded-lg bg-amber-900/60 p-2 text-sm font-bold text-amber-200">NFC je na čtečce vypnuté – zapni ho v nastavení Androidu.</div>
	{:else if nfc === 'browser'}
		<div class="rounded-lg bg-amber-900/60 p-2 text-sm text-amber-200">Čtení karet umí jen aplikace WMS verze 1.4 a novější.</div>
	{/if}
	<form class="flex w-full max-w-xs gap-2" onsubmit={submit}>
		<input class="inp" placeholder="číslo karty (8 znaků)" bind:value={manual} />
		<button class="btn bg-blue-700">OK</button>
	</form>
</div>
