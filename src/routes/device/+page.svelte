<script lang="ts">
	let code = $state('');
	let err = $state('');
	let busy = $state(false);

	async function submit(e: Event) {
		e.preventDefault();
		if (busy) return;
		busy = true;
		err = '';
		try {
			const r = await (
				await fetch('/api/device/enroll', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ code })
				})
			).json();
			if (r.ok) location.href = '/';
			else err = r.error;
		} catch {
			err = 'Server nedostupný';
		} finally {
			busy = false;
		}
	}
</script>

<div class="flex flex-1 flex-col items-center justify-center gap-4 p-4 text-center">
	<div class="text-5xl">🔐</div>
	<div class="text-xl font-black">Zařízení není povoleno</div>
	<div class="text-sm text-gray-400">
		V adminu na PC (Zařízení → Přidat zařízení) vygeneruj kód a zadej ho sem. Stačí jednou.
	</div>
	<form class="flex w-full max-w-xs flex-col gap-2" onsubmit={submit}>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			class="inp text-center text-3xl font-black tracking-widest"
			inputmode="numeric"
			maxlength="6"
			placeholder="000000"
			bind:value={code}
			autofocus
		/>
		{#if err}<div class="text-sm font-bold text-red-400">{err}</div>{/if}
		<button class="btn bg-emerald-600" disabled={busy || code.length !== 6}>Povolit zařízení</button>
	</form>
</div>
