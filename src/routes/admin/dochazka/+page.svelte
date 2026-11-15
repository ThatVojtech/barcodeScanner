<script lang="ts">
	/** Working time of the warehouse staff per month: who is at work now, shifts per person, totals, corrections */
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';

	let { data, form } = $props();
	let editing = $state<number | null>(null);
	let adding = $state(false);

	const h = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
	const monthName = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('cs-CZ', { month: 'long', year: 'numeric' });
	function shiftMonth(d: number) {
		const [y, m] = data.month.split('-').map(Number);
		const t = new Date(y, m - 1 + d, 15);
		goto(`?m=${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`);
	}
	const dayTxt = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' });
	const after = () => async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
		await update({ reset: false });
		editing = null;
		adding = false;
	};
	function csv() {
		const rows = [['Skladník', 'Datum', 'Příchod', 'Odchod', 'Hodin', 'Poznámka']];
		for (const p of data.people)
			for (const s of p.shifts)
				rows.push([
					p.name,
					s.day,
					s.start,
					s.end ?? '',
					s.end || s.running ? (s.minutes / 60).toFixed(2).replace('.', ',') : '',
					[s.endKind === 'asked' ? 'konec doplněn další den' : '', !s.end && !s.running ? 'chybí konec' : '', s.note ?? ''].filter(Boolean).join('; ')
				]);
		const text = '﻿' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
		a.download = `dochazka-${data.month}.csv`;
		a.click();
	}
</script>

<div class="mx-auto flex max-w-5xl flex-col gap-3 p-4">
	<div class="flex flex-wrap items-center gap-2">
		<a href="/admin" class="rounded-lg bg-gray-800 px-3 py-1.5 font-black">←</a>
		<h1 class="flex-1 text-2xl font-black">🕘 Docházka</h1>
		<button class="rounded-lg bg-gray-800 px-3 py-1.5 font-black" onclick={() => shiftMonth(-1)}>‹</button>
		<span class="min-w-36 text-center font-black capitalize">{monthName(data.month)}</span>
		<button class="rounded-lg bg-gray-800 px-3 py-1.5 font-black" onclick={() => shiftMonth(1)}>›</button>
		<button class="rounded-lg bg-gray-700 px-3 py-1.5 text-sm font-bold" onclick={csv}>⬇ CSV (Excel)</button>
	</div>
	<p class="text-xs text-gray-400">
		Příchod = první přihlášení PINem na čtečce. Odchod = vpravo dole na iniciálách „🏠 Končím – jdu domů“. Zamknutí displeje směnu
		neukončí. Kdo zapomene, nic se nedoplní samo: při dalším přihlášení se ho čtečka zeptá „Včera jsi začal(a) v 8:05, v kolik jsi
		skončil(a)?“. Do té doby se ta směna nepočítá.
	</p>
	{#if data.missing}
		<div class="rounded-lg bg-amber-950 p-2 text-sm font-bold text-amber-300">⚠ {data.missing} {data.missing === 1 ? 'směna nemá' : 'směny nemají'} konec – doplní skladník při přihlášení, nebo ji uprav tady.</div>
	{/if}
	<form method="POST" action="?/settings" use:enhance class="flex flex-wrap items-center gap-2 rounded-2xl bg-gray-900 p-3 text-sm">
		<span class="font-black">Obvyklá směna</span>
		<input name="start" value={data.settings.start} class="w-20 rounded bg-gray-800 px-2 py-1 font-mono" />
		–
		<input name="end" value={data.settings.end} class="w-20 rounded bg-gray-800 px-2 py-1 font-mono" />
		<label class="flex items-center gap-1.5 text-gray-300"
			><input type="checkbox" name="clampEarly" checked={data.settings.clampEarly} /> příchod před začátkem počítat až od {data.settings.start}</label
		>
		<button class="rounded bg-teal-700 px-3 py-1 font-black">Uložit</button>
		<span class="text-[11px] text-gray-500">Konec se nabízí jako rychlá odpověď, když někdo zapomene ukončit.</span>
	</form>
	{#if form?.msg}
		<div class="rounded-lg p-2 text-sm font-bold {form.msg.startsWith('⚠') ? 'bg-red-950 text-red-300' : 'bg-emerald-950 text-emerald-300'}">{form.msg}</div>
	{/if}

	<section class="rounded-2xl bg-gray-900 p-3">
		<div class="mb-1.5 text-sm font-black text-gray-300">Teď v práci</div>
		<div class="flex flex-wrap gap-2">
			{#each data.now as n (n.code)}
				<div class="rounded-xl bg-emerald-950 px-3 py-2 ring-1 ring-emerald-600/50">
					<div class="font-black text-emerald-200">🟢 {n.name}</div>
					<div class="text-xs text-emerald-300/80">od {n.start} · {h(n.minutes)} h</div>
				</div>
			{:else}
				<div class="text-sm text-gray-500">Nikdo</div>
			{/each}
		</div>
	</section>

	{#each data.people as p (p.id)}
		<section class="rounded-2xl bg-gray-900 p-3">
			<div class="flex items-baseline gap-3">
				<h2 class="flex-1 text-lg font-black">{p.name} <span class="text-sm text-gray-500">{p.code}</span></h2>
				<div class="text-right">
					<div class="text-xl font-black text-white">{h(p.minutes)} h</div>
					<div class="text-[11px] text-gray-400">{p.days} {p.days === 1 ? 'den' : p.days < 5 ? 'dny' : 'dní'} · průměr {h(Math.round(p.minutes / Math.max(1, p.days)))} h</div>
				</div>
			</div>
			<table class="mt-2 w-full text-sm">
				<thead class="text-left text-[11px] text-gray-500">
					<tr><th class="py-1">Den</th><th>Příchod</th><th>Odchod</th><th class="text-right">Hodin</th><th></th></tr>
				</thead>
				<tbody>
					{#each p.shifts as s (s.id)}
						<tr class="border-t border-gray-800 {s.endKind === 'auto' ? 'bg-amber-950/40' : ''}">
							<td class="py-1.5"><span class="text-gray-500">{s.weekday}</span> <b>{dayTxt(s.day)}</b></td>
							<td class="font-mono">{s.start}{#if s.login}<span class="ml-1 text-[10px] text-gray-500" title="Skutečné přihlášení">({s.login})</span>{/if}</td>
							<td class="font-mono">
								{#if s.running}<span class="font-bold text-emerald-400">v práci…</span>
								{:else if !s.end}<span class="font-bold text-amber-400"
										>{s.endKind === 'pending' ? '⚠ čeká na odpověď skladníka' : '⚠ neví – doplň'}</span
									>
								{:else}{s.end}{s.endDay !== s.day ? ' (+1)' : ''}{/if}
								{#if s.endKind === 'asked'}<span class="ml-1 text-xs text-sky-300" title="Zapomněl ukončit, konec řekl při dalším přihlášení">↩ doplnil</span>{/if}
								{#if s.endKind === 'auto'}<span class="ml-1 text-xs font-bold text-amber-400">⚠ zapomněl</span>{/if}
								{#if s.edited}<span class="ml-1 text-xs text-violet-300" title="Upraveno v adminu">✏</span>{/if}
								{#if s.note}<span class="ml-1 text-xs text-gray-400">{s.note}</span>{/if}
							</td>
							<td class="text-right font-black">{!s.end && !s.running ? '?' : h(s.minutes)}</td>
							<td class="text-right">
								<button class="rounded bg-gray-800 px-2 py-0.5 text-xs" onclick={() => (editing = editing === s.id ? null : s.id)}>Upravit</button>
							</td>
						</tr>
						{#if editing === s.id}
							<tr>
								<td colspan="5" class="pb-2">
									<form method="POST" action="?/edit" use:enhance={after} class="flex flex-wrap items-center gap-2 rounded-lg bg-gray-950 p-2 text-sm">
										<input type="hidden" name="id" value={s.id} />
										<input type="date" name="day" value={s.day} class="rounded bg-gray-800 px-2 py-1" />
										příchod <input name="start" value={s.start} class="w-20 rounded bg-gray-800 px-2 py-1 font-mono" />
										odchod <input name="end" value={s.end ?? ''} placeholder="—" class="w-20 rounded bg-gray-800 px-2 py-1 font-mono" />
										<input name="note" value={s.note ?? ''} placeholder="poznámka" class="min-w-32 flex-1 rounded bg-gray-800 px-2 py-1" />
										<button class="rounded bg-teal-700 px-3 py-1 font-black">Uložit</button>
										<button formaction="?/remove" class="rounded bg-gray-800 px-3 py-1 text-red-300" onclick={(e) => !confirm('Smazat tuhle směnu?') && e.preventDefault()}>Smazat</button>
									</form>
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</section>
	{:else}
		<div class="rounded-2xl bg-gray-900 p-6 text-center text-gray-500">V tomhle měsíci zatím žádná docházka.</div>
	{/each}

	<section class="rounded-2xl bg-gray-900 p-3">
		{#if adding}
			<form method="POST" action="?/add" use:enhance={after} class="flex flex-wrap items-center gap-2 text-sm">
				<select name="operator" class="rounded bg-gray-800 px-2 py-1">
					{#each data.operators as o (o.id)}<option value={o.id}>{o.name} ({o.code})</option>{/each}
				</select>
				<input type="date" name="day" value={data.today} class="rounded bg-gray-800 px-2 py-1" />
				příchod <input name="start" placeholder="7:00" class="w-20 rounded bg-gray-800 px-2 py-1 font-mono" />
				odchod <input name="end" placeholder="15:30" class="w-20 rounded bg-gray-800 px-2 py-1 font-mono" />
				<input name="note" placeholder="poznámka (např. dovolená, doplněno)" class="min-w-32 flex-1 rounded bg-gray-800 px-2 py-1" />
				<button class="rounded bg-teal-700 px-3 py-1 font-black">Přidat</button>
				<button type="button" class="rounded bg-gray-800 px-3 py-1" onclick={() => (adding = false)}>Zrušit</button>
			</form>
		{:else}
			<button class="rounded-lg bg-gray-800 px-3 py-1.5 text-sm font-bold" onclick={() => (adding = true)}>+ Přidat směnu ručně</button>
		{/if}
	</section>
</div>
