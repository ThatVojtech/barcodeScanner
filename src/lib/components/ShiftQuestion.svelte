<script lang="ts">
	/**
	 * "Včera jsi začal(a) v 8:05 – v kolik jsi skončil(a)?" – after login when a shift of an earlier day was not ended.
	 * Digits from the scanner keypad go in straight away (1630 = 16:30), Enter saves. Quick buttons: last scan,
	 * usual end. "Nevím" leaves it for the admin. Nothing is filled in automatically.
	 */
	import { onMount } from 'svelte';
	import { useBarcodeScanner } from '$lib/scanner.svelte';
	import { ui, ok, buzz } from '$lib/feedback.svelte';

	type Q = { id: number; day: string; dayWord: string; start: string; lastActivity: string | null; usualEnd: string };
	let { q, ondone }: { q: Q; ondone: () => void } = $props();

	/** end being typed; the start can be corrected too (tap it) – e.g. the first thing in the morning wasn't on the scanner */
	let digits = $state('');
	let field = $state<'end' | 'start'>('end');
	let startDigits = $state('');
	let startTouched = $state(false);
	const fmt = (d: string) => (d.length <= 2 ? d : `${d.slice(0, -2)}:${d.slice(-2)}`);
	const startShown = $derived(startTouched ? fmt(startDigits) : q.start);
	let err = $state('');
	let busy = $state(false);
	let unknownArmed = $state(false);

	onMount(() => {
		ui.overlay = true;
		return () => (ui.overlay = false);
	});

	const shown = $derived(fmt(digits));
	const minutes = (t: string) => {
		const [h, m] = t.split(':').map(Number);
		return h * 60 + m;
	};
	const usualOk = $derived(minutes(q.usualEnd) > minutes(q.start));
	const startArg = () => (startTouched && startDigits ? startDigits : undefined);

	async function send(body: object) {
		if (busy) return;
		busy = true;
		err = '';
		try {
			const r = await (await fetch('/api/auth/shift-answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: q.id, ...body }) })).json();
			if (!r.ok) {
				err = r.error;
				buzz();
				return;
			}
			ok();
			ondone();
		} catch (e) {
			err = 'Chyba spojení – zkus znovu';
			buzz();
		} finally {
			busy = false;
		}
	}
	const answer = (time: string) => send({ time, start: startArg() });
	function save() {
		if (!digits) {
			err = 'Naťukej čas, třeba 1630';
			buzz();
			return;
		}
		answer(digits);
	}
	function key(k: string) {
		err = '';
		if (field === 'start') {
			if (/^\d$/.test(k)) startDigits = (startTouched ? startDigits + k : k).slice(0, 4);
			else if (k === 'Backspace') startDigits = (startTouched ? startDigits : '').slice(0, -1);
			else if (k === 'Enter') field = 'end';
			if (k !== 'Enter') startTouched = true;
			return;
		}
		if (/^\d$/.test(k)) digits = (digits + k).slice(0, 4);
		else if (k === 'Backspace') digits = digits.slice(0, -1);
		else if (k === 'Enter') save();
	}
	useBarcodeScanner({ overlay: true, onScan: () => {}, onKey: key });
</script>

<div class="fixed inset-0 z-[55] flex flex-col justify-end bg-black/85 p-2">
	<div class="flex flex-col gap-2 rounded-2xl border border-amber-500/60 bg-gray-900 p-3">
		<div class="text-base font-black text-amber-300">🕘 Docházka</div>
		<div class="text-lg leading-snug font-black text-white">{q.dayWord} jsi zapomněl(a) ukončit směnu. V kolik jsi skončil(a)?</div>
		<div class="grid grid-cols-2 gap-1.5">
			<button
				type="button"
				class="rounded-lg border-2 bg-black px-2 py-1.5 text-left {field === 'start' ? 'border-amber-500' : 'border-gray-700'}"
				onclick={() => (field = 'start')}
			>
				<div class="text-[10px] font-bold text-gray-400">{q.dayWord} start {field === 'start' ? '– piš čas' : '✏ změnit'}</div>
				<div class="font-mono text-2xl font-black {startTouched ? 'text-amber-300' : 'text-white'}">{startShown || '_ _ : _ _'}</div>
			</button>
			<button
				type="button"
				class="rounded-lg border-2 bg-black px-2 py-1.5 text-left {err ? 'border-red-500' : field === 'end' ? 'border-amber-500' : 'border-gray-700'}"
				onclick={() => (field = 'end')}
			>
				<div class="text-[10px] font-bold text-gray-400">Konec</div>
				<div class="font-mono text-2xl font-black text-white">{shown || '_ _ : _ _'}</div>
			</button>
		</div>
		{#if err}<div class="text-sm font-bold text-red-400">{err}</div>{:else}
			<div class="text-[11px] text-gray-400">
				Naťukej konec na klávesnici a <b>Enter</b> (<b>1630</b> = 16:30). Když začátek nesedí (ráno jsi dělal(a) něco mimo čtečku), ťukni na start a oprav ho.
			</div>{/if}

		<div class="grid grid-cols-2 gap-1.5">
			{#if q.lastActivity}
				<button class="btn bg-gray-800 py-2.5 text-sm font-black" disabled={busy} onclick={() => answer(q.lastActivity!)}>
					{q.lastActivity}<span class="block text-[10px] font-normal text-gray-400">naposledy pípnuto</span>
				</button>
			{/if}
			{#if usualOk}
				<button class="btn bg-gray-800 py-2.5 text-sm font-black" disabled={busy} onclick={() => answer(q.usualEnd)}>
					{q.usualEnd}<span class="block text-[10px] font-normal text-gray-400">obvyklý konec</span>
				</button>
			{/if}
		</div>
		<div class="grid grid-cols-6 gap-1">
			{#each ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'] as d (d)}
				<button type="button" class="rounded-lg bg-gray-800 py-2 text-lg font-black active:bg-amber-700" onclick={() => key(d)}>{d}</button>
			{/each}
			<button type="button" class="col-span-2 rounded-lg bg-gray-800 py-2 text-lg font-black" onclick={() => key('Backspace')}>⌫</button>
		</div>
		<button class="btn bg-amber-500 py-3 text-base font-black text-black" disabled={busy} onclick={save}>✔ Uložit {shown ? `(${shown})` : ''}</button>
		<button
			class="btn py-2 text-xs {unknownArmed ? 'bg-red-700 text-white' : 'bg-gray-800 text-gray-400'}"
			disabled={busy}
			onclick={() => (unknownArmed ? send({ unknown: true }) : ((unknownArmed = true), setTimeout(() => (unknownArmed = false), 4000)))}
		>
			{unknownArmed ? 'Opravdu nevíš? Doplní vedoucí – ťukni znovu' : 'Nevím'}
		</button>
	</div>
</div>
