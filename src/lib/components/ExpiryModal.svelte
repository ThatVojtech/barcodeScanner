<script lang="ts">
	/**
	 * Expiry of one příjemka line. Opens by itself after a product is scanned; no field has to be tapped:
	 * the scanner's keypad digits go straight in (0327 = 03/2027, 310327 = 31. 3. 2027), Enter saves.
	 * A scanned label with a date (manufacturer's text or GS1) is saved right away; a scanned product EAN
	 * closes the window and is added to the příjemka as usual (the line stays red and is reminded at "Dokončit").
	 */
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ok, buzz } from '$lib/feedback.svelte';
	import { eanProblem } from '$lib/ean';
	import { expiryText, gs1Expiry, parseExpiryText, parseGs1, parseTypedExpiry } from '$lib/gs1';

	let {
		name,
		current = null,
		currentBatch = null,
		onsave,
		oncancel,
		onscan
	}: {
		name: string;
		current?: string | null;
		currentBatch?: string | null;
		/** expiry '-' = the product has none, null = clear */
		onsave: (expiry: string | null, batch: string | null) => void;
		oncancel: () => void;
		/** a product EAN scanned instead of a date */
		onscan: (code: string) => void;
	} = $props();

	let digits = $state('');
	// svelte-ignore state_referenced_locally
	let batch = $state(currentBatch ?? '');
	let err = $state('');
	let batchFocused = $state(false);

	const typed = $derived(parseTypedExpiry(digits));

	function save() {
		if (!digits) {
			err = 'Naťukej datum (0327 = 03/2027), nebo dej „Bez expirace“';
			buzz();
			return;
		}
		if (!typed) {
			err = `„${digits}“ není datum – 4 číslice = měsíc a rok (0327), 6 číslic = den, měsíc, rok (310327)`;
			buzz();
			return;
		}
		ok();
		onsave(typed, batch.trim() || null);
	}
	function key(k: string) {
		err = '';
		if (/^\d$/.test(k)) digits = (digits + k).slice(0, 8);
		else if (k === 'Backspace') digits = digits.slice(0, -1);
		else if (k === 'Enter') save();
		else if (k === 'Escape') oncancel();
	}

	useBarcodeScanner({
		enabled: () => !batchFocused,
		onScan: (raw) => {
			const g = parseGs1(raw);
			const label = g ? null : parseExpiryText(raw);
			const exp = g ? gs1Expiry(g) : (label?.expiry ?? null);
			if (exp) {
				ok();
				onsave(exp, (g ? g.batch : label?.batch) ?? (batch.trim() || null));
				return;
			}
			if (!g && !eanProblem(raw)) {
				onscan(raw); // the next product – date of this one stays to be filled in
				return;
			}
			buzz();
			err = `V kódu „${raw.slice(0, 40)}“ není datum – naťukej ho`;
		},
		onKey: key
	});

	const fmtDigits = $derived(
		digits.length <= 4 ? digits.replace(/^(\d{2})(\d{0,2})$/, (_, a, b) => (b ? `${a}/${b}` : a)) : digits.replace(/^(\d{2})(\d{2})(\d{0,4})$/, '$1.$2.$3')
	);
</script>

<div class="fixed inset-0 z-40 flex flex-col justify-end bg-black/80 p-2">
	<div class="flex flex-col gap-2 rounded-xl border border-emerald-600/60 bg-gray-900 p-3">
		<div class="flex items-baseline gap-2">
			<div class="flex-1 text-base font-black text-emerald-300">⏳ Datum spotřeby</div>
			{#if current}<div class="text-xs text-gray-400">teď: <b class="text-white">{expiryText(current)}</b></div>{/if}
		</div>
		<div class="text-sm leading-tight font-bold">{name}</div>

		<div class="flex items-center gap-2 rounded-lg border-2 {err ? 'border-red-500' : 'border-emerald-500'} bg-black px-3 py-2">
			<div class="min-h-9 flex-1 text-center font-mono text-3xl font-black tracking-wider text-white">{fmtDigits || '_ _ _ _'}</div>
			{#if typed}<div class="shrink-0 text-sm font-black text-emerald-300">= {expiryText(typed)}</div>{/if}
		</div>
		{#if err}<div class="text-sm font-bold text-red-400">{err}</div>{:else}
			<div class="text-[11px] text-gray-400">Naťukej na klávesnici čtečky a <b>Enter</b>: <b>0327</b> = 03/2027 · <b>310327</b> = 31. 3. 2027 · nebo pípni štítek s datem</div>
		{/if}

		<div class="grid grid-cols-6 gap-1">
			{#each ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as d (d)}
				<button type="button" class="rounded-lg bg-gray-800 py-2 text-lg font-black active:bg-emerald-700" onclick={() => key(d)}>{d}</button>
			{/each}
			<button type="button" class="col-span-2 rounded-lg bg-gray-800 py-2 text-lg font-black active:bg-gray-600" onclick={() => key('Backspace')}>⌫</button>
		</div>

		<input
			class="inp text-sm"
			autocomplete="off"
			placeholder="Šarže / LOT (nepovinné)"
			bind:value={batch}
			onfocus={() => (batchFocused = true)}
			onblur={() => (batchFocused = false)}
		/>

		<button type="button" class="btn bg-emerald-600 py-2.5 text-base font-black text-white" onclick={save}>✔ Uložit (Enter)</button>
		<div class="flex gap-1.5">
			<button type="button" class="btn flex-1 bg-gray-800 text-sm" onclick={() => (ok(), onsave('-', null))}>Bez expirace</button>
			{#if current}
				<button type="button" class="btn flex-1 bg-gray-800 text-sm text-red-300" onclick={() => onsave(null, null)}>Smazat</button>
			{/if}
			<button type="button" class="btn flex-1 bg-gray-800 text-sm text-gray-400" onclick={oncancel}>Později</button>
		</div>
	</div>
</div>
