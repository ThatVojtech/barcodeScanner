<script lang="ts">
	import { ok, buzz } from '$lib/feedback.svelte';

	let { hasOperators = true, onlogin }: { hasOperators?: boolean; onlogin: (op: { code: string; name: string }) => void } =
		$props();

	let pin = $state('');
	let err = $state('');
	let busy = $state(false);
	let done = false;

	async function tryLogin(value: string, auto: boolean) {
		const r = await (
			await fetch('/api/auth/login', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ pin: value, auto })
			})
		).json();
		return r;
	}

	function success(op: { code: string; name: string }) {
		if (done) return;
		done = true;
		ok();
		onlogin(op);
	}

	/** Auto-login: PINs are prefix-free, so as soon as the typed digits match someone, let them in */
	async function autoTry(value: string) {
		try {
			const r = await tryLogin(value, true);
			if (r.ok && pin === value) success(r.operator);
		} catch {}
	}

	/** OK / Enter: explicit attempt with an error message */
	async function submit() {
		if (busy || pin.length < 3) return;
		busy = true;
		err = '';
		try {
			const r = await tryLogin(pin, false);
			if (r.ok) success(r.operator);
			else {
				buzz();
				err = r.error || 'Neplatný PIN';
			}
		} catch {
			buzz();
			err = 'Server nedostupný';
		} finally {
			pin = '';
			busy = false;
		}
	}

	function press(k: string) {
		err = '';
		if (k === '⌫') pin = pin.slice(0, -1);
		else if (k === 'OK') submit();
		else if (pin.length < 8) {
			pin += k;
			if (pin.length >= 3) autoTry(pin);
		}
	}

	// HW keypad on the PDA (capture phase so pages underneath never see the keys)
	function onkeydown(e: KeyboardEvent) {
		e.stopPropagation();
		if (/^\d$/.test(e.key)) press(e.key);
		else if (e.key === 'Backspace') press('⌫');
		else if (e.key === 'Enter') press('OK');
		else return;
		e.preventDefault();
	}
</script>

<svelte:window onkeydowncapture={onkeydown} />

<div class="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-black p-4">
	<div class="text-lg font-black text-gray-300">🔒 Zadej PIN</div>
	<div class="-mt-3 text-[11px] text-gray-500">Pustí tě samo, jakmile PIN sedí</div>
	<div class="flex h-12 items-center gap-3">
		{#each Array(Math.max(pin.length, 4)) as _, i}
			<div class="h-4 w-4 rounded-full {i < pin.length ? 'bg-white' : 'bg-gray-700'}"></div>
		{/each}
	</div>
	<div class="h-5 text-sm font-bold text-red-400">
		{err || (!hasOperators ? 'Zatím žádní skladníci – přidej je v /admin na PC' : '')}
	</div>
	<div class="grid w-full max-w-xs grid-cols-3 gap-2">
		{#each ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'] as k}
			<button
				type="button"
				class="rounded-xl py-4 text-2xl font-black active:scale-95 {k === 'OK'
					? 'bg-emerald-600'
					: k === '⌫'
						? 'bg-gray-700'
						: 'bg-gray-800'}"
				disabled={busy}
				onclick={() => press(k)}
			>
				{k}
			</button>
		{/each}
	</div>
</div>
