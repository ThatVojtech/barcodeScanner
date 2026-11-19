<script lang="ts">
	/** Admin overview: tiles with the state of everything; each leads to its page */
	import { enhance } from '$app/forms';
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';
	let { data, form } = $props();

	let pohoda = $state<{ online: boolean; pendingCount: number } | null>(null);
	onMount(async () => {
		try {
			pohoda = await (await fetch('/api/pohoda/status')).json();
		} catch {}
	});
	const h = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`;
	const a = $derived(data.agent);
	const agentOk = $derived(Boolean(a && a.ago < 30));
	type Tone = 'ok' | 'warn' | 'bad' | 'plain';
	const toneCls: Record<Tone, string> = {
		ok: 'border-emerald-700/60 bg-emerald-950/40',
		warn: 'border-amber-600/60 bg-amber-950/40',
		bad: 'border-red-600/60 bg-red-950/40',
		plain: 'border-gray-800 bg-gray-900'
	};
</script>

<svelte:head><title>Přehled – WMS Admin</title></svelte:head>

{#snippet tile(href: string, icon: string, title: string, tone: Tone, body: Snippet)}
	<a {href} class="flex flex-col gap-1.5 rounded-2xl border p-4 transition hover:brightness-125 {toneCls[tone]}">
		<div class="flex items-center gap-2 text-sm font-black text-gray-200"><span class="text-lg">{icon}</span>{title}<span class="ml-auto text-gray-500">›</span></div>
		{@render body()}
	</a>
{/snippet}

{#snippet work()}
	{#if data.atWork.length}
		{#each data.atWork as w (w.name)}<div class="text-sm"><b class="text-white">🟢 {w.name}</b> <span class="text-gray-400">od {w.start} · {h(w.minutes)}</span></div>{/each}
	{:else}<div class="text-sm text-gray-400">Teď nikdo</div>{/if}
	{#if data.missingShifts}<div class="text-xs font-bold text-amber-300">⚠ {data.missingShifts}× chybí konec směny</div>{/if}
{/snippet}
{#snippet printers()}
	{#if agentOk && a}
		<div class="text-sm text-white">Zebra: <b>{a.printer || '⚠ nenalezena'}</b></div>
		<div class="text-sm text-white">TJ45: <b>{a.png ? a.labelPrinter || '⚠ nenalezena' : '⚠ přeinstaluj pomocníka'}</b></div>
	{:else}
		<div class="text-sm font-bold text-red-300">Pomocník na skladovém PC neodpovídá</div>
	{/if}
	{#if data.failedPrints}<div class="text-xs font-bold text-red-300">{data.failedPrints}× chyba tisku za 24 h</div>{/if}
{/snippet}
{#snippet labels()}
	<div class="text-sm text-white"><b class="text-amber-300">{data.labels.suggested ?? 0}</b> párů ke kontrole</div>
	<div class="text-xs text-gray-400">{data.labels.confirmed ?? 0} potvrzených · {data.labels.labels ?? 0} popisků</div>
{/snippet}
{#snippet backup()}
	{#if data.backup}
		<div class="text-sm text-white">Poslední: <b>{data.backup.time}</b></div>
		<div class="text-xs text-gray-400">{data.backupCount} záloh uloženo</div>
	{:else}<div class="text-sm font-bold text-red-300">Zatím žádná záloha</div>{/if}
{/snippet}
{#snippet pohodaBody()}
	{#if !pohoda}<div class="text-sm text-gray-400">Zjišťuji…</div>
	{:else if pohoda.online}
		<div class="text-sm font-bold text-emerald-300">✔ Připojená</div>
		<div class="text-xs text-gray-400">{pohoda.pendingCount ? `${pohoda.pendingCount} změn čeká na odeslání` : 'nic nečeká na odeslání'}</div>
	{:else}<div class="text-sm font-bold text-red-300">Nepřipojená – čtečky jedou z e-shopu</div>{/if}
{/snippet}
{#snippet other()}
	<div class="text-sm text-white">💳 Terminál {data.comgate ? 'nastaven' : 'není nastaven'}</div>
	<div class="text-xs text-gray-400">📇 {data.contacts} kontaktů zákazníků</div>
{/snippet}

<div class="flex flex-col gap-4">
	<div class="flex flex-wrap items-center gap-3">
		<div class="flex-1">
			<h1 class="text-2xl font-black">Přehled</h1>
			<p class="text-xs text-gray-400">Stav skladu na jednom místě – kliknutím na dlaždici otevřeš detail.</p>
		</div>
		<form method="POST" action="?/backup" use:enhance>
			<button class="rounded-lg bg-blue-700 px-3 py-2 text-sm font-black">💾 Zálohovat teď</button>
		</form>
	</div>
	{#if form?.error}<div class="rounded-lg bg-red-900/60 px-3 py-2 font-bold text-red-200">{form.error}</div>{/if}
	{#if form?.success}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 font-bold text-emerald-200">{form.success}</div>{/if}

	<div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
		{@render tile('/admin/dochazka', '🕘', 'Docházka', data.missingShifts ? 'warn' : data.atWork.length ? 'ok' : 'plain', work)}
		{@render tile('/sync', '🔗', 'Pohoda', !pohoda ? 'plain' : pohoda.online ? 'ok' : 'bad', pohodaBody)}
		{@render tile('/admin/tisk', '🖨', 'Tiskárny', !agentOk || data.failedPrints || (a && !a.png) ? 'bad' : 'ok', printers)}
		{@render tile('/admin/popisky', '🏷', 'Popisky CZ / SK', data.labels.suggested ? 'warn' : 'plain', labels)}
		{@render tile('/admin/zalohy', '💾', 'Zálohy', !data.backup || data.backup.hoursAgo > 30 ? 'bad' : 'ok', backup)}
		{@render tile('/admin/platby', '⚙', 'Ostatní', 'plain', other)}
	</div>

	<div class="flex flex-wrap gap-2 text-sm">
		<a href="/faktury" class="rounded-lg bg-indigo-700 px-3 py-2 font-black">🧾 Faktury z výdejek</a>
		<a href="/pozice" class="rounded-lg bg-gray-800 px-3 py-2 font-black">🗺 Mapa skladu</a>
		<a href="/pozice/bez-pozice" class="rounded-lg bg-gray-800 px-3 py-2 font-black">❓ Produkty bez pozice</a>
		<a href="/admin/pozice-qr" class="rounded-lg bg-gray-800 px-3 py-2 font-black">🖨 QR štítky pozic</a>
	</div>
</div>
