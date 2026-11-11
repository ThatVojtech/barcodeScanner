<script lang="ts">
	/**
	 * Gym: extend a member – pick a tariff → order on the gym web → QR on screen → wait for the transfer,
	 * or cash (confirmed by the logged-in operator). Keys: 1-9 tariff, * student, 0 back.
	 */
	import { onMount } from 'svelte';
	import { ok, buzz } from '$lib/feedback.svelte';

	type Tariff = { id: string; name: string; priceReal: number; priceStudent: number; kind: 'entries' | 'membership' | 'other' };
	type Order = { vs: string; amount: number; product: string; qrCode: string };
	type Status = { vs: string; product: string; expectedAmount: number; paidAmount: number; status: string };

	let {
		customer,
		hint = '',
		blocked = { entries: false, membership: false },
		resumeVs = null,
		onDone,
		onBack
	}: {
		customer: { id: number; firstName: string; lastName: string; isStudent?: boolean };
		hint?: string;
		/** product kinds the gym web would refuse for this member (greyed out with the reason) */
		blocked?: { entries: boolean; membership: boolean };
		/** show the QR of an existing unpaid order instead of creating a new one */
		resumeVs?: string | null;
		onDone: (paid: boolean) => void;
		onBack: () => void;
	} = $props();

	type Step = 'pick' | 'creating' | 'qr' | 'paid' | 'error';
	let step = $state<Step>('pick');
	let tariffs = $state<Tariff[]>([]);
	let isStudent = $state(false);
	let order = $state<Order | null>(null);
	let status = $state<Status | null>(null);
	let error = $state('');
	let waitedSec = $state(0);
	let syncNote = $state('');
	let cashArmed = $state(false);
	let cashBusy = $state(false);
	let pollTimer: ReturnType<typeof setInterval> | undefined;
	let tick = 0;
	// last time the gym web was asked to pull payments from its Fio (its limit: 1 request / 30 s)
	let lastSyncAt = $state(0);
	let checking = $state(false);
	let nowTick = $state(Date.now());

	onMount(() => {
		isStudent = !!customer.isStudent;
		fetch('/api/gym/tariffs')
			.then(async (r) => {
				const d = await r.json();
				if (!r.ok) throw new Error(d?.error ?? `HTTP ${r.status}`);
				tariffs = d.tariffs ?? [];
				if (!tariffs.length) error = 'Ceník je prázdný';
			})
			.catch((e) => (error = 'Ceník se nepodařilo načíst: ' + (e?.message ?? e)));
		if (resumeVs) resume(resumeVs);
		return () => clearInterval(pollTimer);
	});

	const price = (t: Tariff) => (isStudent ? t.priceStudent : t.priceReal);
	const isBlocked = (t: Tariff) => (t.kind === 'entries' && blocked.entries) || (t.kind === 'membership' && blocked.membership);

	async function choose(t: Tariff) {
		if (isBlocked(t)) return buzz();
		step = 'creating';
		error = '';
		try {
			const res = await fetch('/api/gym/orders', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ customerId: customer.id, productId: t.id, isStudent })
			});
			const data = await res.json();
			if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
			order = { vs: data.order.vs, amount: data.order.amount, product: data.order.product, qrCode: data.order.qrCode };
			startWaiting();
		} catch (e) {
			error = (e as Error).message;
			step = 'pick';
			buzz();
		}
	}

	async function resume(vs: string) {
		step = 'creating';
		try {
			const res = await fetch(`/api/gym/orders/${vs}?qr=1`);
			const data = await res.json();
			if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
			status = data.order;
			if (data.order.status === 'PAID') return void (step = 'paid');
			order = { vs: data.order.vs, amount: data.order.expectedAmount - data.order.paidAmount, product: data.order.product, qrCode: data.qr?.qrCode ?? '' };
			startWaiting();
		} catch (e) {
			error = (e as Error).message;
			step = 'error';
			buzz();
		}
	}

	function startWaiting() {
		step = 'qr';
		waitedSec = 0;
		tick = 0;
		clearInterval(pollTimer);
		// every 5 s read the order; every 30 s the gym web checks its Fio account first
		pollTimer = setInterval(() => {
			waitedSec += 5;
			tick += 1;
			poll(tick % 6 === 0);
		}, 5000);
		poll(true);
	}

	let polling = false;
	async function poll(sync: boolean) {
		if (!order || polling || step !== 'qr') return;
		polling = true;
		try {
			const res = await fetch(`/api/gym/orders/${order.vs}${sync ? '?sync=1' : ''}`);
			const data = await res.json();
			if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
			status = data.order;
			if (sync) {
				lastSyncAt = Date.now();
				syncNote = 'banka zkontrolována ' + new Date().toLocaleTimeString('cs-CZ');
			}
			if (status?.status === 'PAID') markPaid();
		} catch (e) {
			syncNote = 'chyba: ' + (e as Error).message;
		} finally {
			polling = false;
		}
	}

	/** "Zkontrolovat platbu teď": the gym web runs its reconciler now (same as its button) */
	async function checkNow() {
		if (checking) return;
		checking = true;
		const wait = Math.max(0, lastSyncAt + 31_000 - Date.now());
		if (wait) await new Promise((r) => setTimeout(r, wait));
		// a regular poll may be running – wait for it so this one isn't skipped
		while (polling) await new Promise((r) => setTimeout(r, 200));
		tick = 0; // the next automatic sync comes 30 s after this one
		await poll(true);
		checking = false;
	}

	$effect(() => {
		if (step !== 'qr') return;
		const t = setInterval(() => (nowTick = Date.now()), 1000);
		return () => clearInterval(t);
	});

	function markPaid() {
		clearInterval(pollTimer);
		step = 'paid';
		ok();
	}

	async function cash() {
		if (!order || cashBusy) return;
		if (!cashArmed) {
			cashArmed = true;
			setTimeout(() => (cashArmed = false), 4000);
			return;
		}
		cashArmed = false;
		cashBusy = true;
		try {
			const res = await fetch(`/api/gym/orders/${order.vs}/cash`, { method: 'POST' });
			const data = await res.json();
			if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
			status = data.order;
			markPaid();
		} catch (e) {
			error = (e as Error).message;
			buzz();
		} finally {
			cashBusy = false;
		}
	}

	function close() {
		clearInterval(pollTimer);
		onDone(step === 'paid');
	}

	function onKey(e: KeyboardEvent) {
		if (e.target instanceof HTMLInputElement) return;
		if (e.key === '0' || e.key === 'Escape') {
			e.preventDefault();
			if (step === 'pick') onBack();
			else close();
			return;
		}
		if (step === 'pick') {
			if (e.key === '*') return void (isStudent = !isStudent);
			const n = Number(e.key);
			if (n >= 1 && n <= tariffs.length) choose(tariffs[n - 1]);
		}
	}
	const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
</script>

<svelte:window onkeydown={onKey} />

<section class="flex flex-1 flex-col">
	<div class="bg-gray-900 px-3 py-2 text-sm text-gray-300">
		<span class="font-bold text-white">{customer.firstName} {customer.lastName}</span> · #{customer.id}
	</div>

	{#if step === 'pick'}
		<div class="flex-1 space-y-2 overflow-auto p-2.5">
			<div class="flex items-center justify-between">
				<h2 class="text-lg font-black">Prodloužit – vyber produkt</h2>
				<button class="btn px-3 py-1.5 text-sm {isStudent ? 'bg-blue-700' : 'bg-gray-800'}" onclick={() => (isStudent = !isStudent)}>
					{isStudent ? 'Student ✓' : 'Student'} <span class="text-xs text-gray-400">(*)</span>
				</button>
			</div>
			{#if hint}<div class="rounded bg-amber-950/60 p-2 text-xs text-amber-300">{hint}</div>{/if}
			{#if error}<div class="rounded bg-red-900/60 p-2 text-sm">{error}</div>{/if}
			{#if !tariffs.length && !error}<div class="text-gray-500">Načítám ceník…</div>{/if}
			{#each tariffs as t, i (t.id)}
				{@const off = isBlocked(t)}
				<button class="btn flex w-full items-center justify-between py-3.5 text-left {off ? 'bg-gray-900 text-gray-600' : 'bg-gray-800'}" disabled={off} onclick={() => choose(t)}>
					<span>
						<span class="mr-2 rounded bg-black px-1.5 text-sm text-gray-500">{i + 1}</span>{t.name}
						{#if off}<span class="block text-xs text-orange-400">{t.kind === 'entries' ? 'má aktivní měsíční permici' : 'má nevyčerpané vstupy'}</span>{/if}
					</span>
					<span class="text-xl font-black {off ? 'text-gray-600' : 'text-green-300'}">{price(t)} Kč</span>
				</button>
			{/each}
		</div>
		<div class="p-2.5"><button class="btn w-full bg-gray-800" onclick={onBack}>Zpět (0)</button></div>
	{:else if step === 'creating'}
		<div class="flex flex-1 items-center justify-center text-xl font-bold text-yellow-300">Vytvářím platbu na gym webu…</div>
	{:else if step === 'qr' && order}
		<div class="flex flex-1 flex-col items-center overflow-auto p-2.5">
			<div class="text-center">
				<div class="text-sm text-gray-400">{order.product}</div>
				<div class="text-4xl font-black">{order.amount} Kč</div>
				<div class="font-mono text-xs text-gray-500">VS {order.vs}</div>
			</div>
			{#if order.qrCode}<img src={order.qrCode} alt="QR platba" class="my-2 w-full max-w-[300px] rounded-lg bg-white p-1" />{/if}
			<div class="animate-pulse text-lg font-bold text-yellow-300">Čekám na platbu… {mmss(waitedSec)}</div>
			<div class="text-center text-xs text-gray-500">Člen naskenuje QR v bance. {syncNote}</div>
			{#if status && status.paidAmount > 0 && status.status !== 'PAID'}
				<div class="mt-1 text-sm text-orange-300">Částečně zaplaceno: {status.paidAmount} / {status.expectedAmount} Kč</div>
			{/if}
			{#if waitedSec >= 180}<div class="mt-1 text-center text-xs text-gray-400">Až platba dorazí, gym web ji připíše sám – okno můžeš zavřít.</div>{/if}
			{#if error}<div class="mt-2 rounded bg-red-900/60 p-2 text-sm">{error}</div>{/if}
		</div>
		{@const waitS = Math.max(0, Math.ceil((lastSyncAt + 31_000 - nowTick) / 1000))}
		<div class="px-2.5">
			<button class="btn w-full bg-blue-600 py-3 font-black" disabled={checking} onclick={checkNow}>
				{#if checking}
					{waitS > 0 ? `Zkontroluji za ${waitS} s (limit banky)…` : 'Kontroluji banku…'}
				{:else}
					🔄 Zkontrolovat platbu teď{waitS > 0 ? ` · banka dovolí za ${waitS} s` : ''}
				{/if}
			</button>
		</div>
		<div class="grid grid-cols-2 gap-2 p-2.5">
			<button class="btn bg-gray-800" onclick={close}>Zavřít (0)</button>
			<button class="btn {cashArmed ? 'bg-amber-600 text-black' : 'bg-emerald-800'}" disabled={cashBusy} onclick={cash}>
				{cashBusy ? 'Zapisuji…' : cashArmed ? `Přijato ${order.amount} Kč? Ťukni znovu` : '💵 Hotově'}
			</button>
		</div>
	{:else if step === 'paid'}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 bg-green-700 p-6 text-center">
			<div class="text-6xl">✓</div>
			<div class="text-3xl font-black">ZAPLACENO</div>
			<div class="text-lg">{status?.product ?? order?.product}</div>
			<div class="text-sm text-green-100">Připsáno na gym webu.</div>
			<button class="btn mt-4 bg-black/30" onclick={close}>Pokračovat</button>
		</div>
	{:else}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
			<div class="text-2xl font-black text-red-400">Chyba</div>
			<div class="text-sm">{error}</div>
			<button class="btn bg-gray-800" onclick={close}>Zpět (0)</button>
		</div>
	{/if}
</section>
