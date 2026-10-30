<script lang="ts">
	let { form } = $props();
</script>

<svelte:head><title>WMS Admin – přihlášení</title></svelte:head>

<div class="flex flex-1 items-center justify-center p-4">
	<form method="POST" class="flex w-full max-w-sm flex-col gap-3 rounded-2xl bg-gray-900 p-6">
		<h1 class="text-xl font-black">WMS Admin</h1>
		<!-- svelte-ignore a11y_autofocus -->
		<input class="inp" type="password" name="password" placeholder="Heslo" autofocus required />
		{#if form?.error}<div class="text-sm font-bold text-red-400">{form.error}</div>{/if}
		<button class="btn bg-emerald-600">Přihlásit</button>
	</form>
</div>
