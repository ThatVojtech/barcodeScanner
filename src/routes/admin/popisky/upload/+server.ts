import { json } from '@sveltejs/kit';
import { addTextLabel, addUploadedLabel, relink } from '$lib/server/labels';

/**
 * New label: multipart { file } (.docx / .odt) or { text }, optionally { productId, group } to put it
 * on a product right away.
 */
export const POST = async ({ request }) => {
	try {
		const f = await request.formData();
		const file = f.get('file');
		const text = String(f.get('text') ?? '');
		const l =
			file instanceof File && file.size
				? await addUploadedLabel(file.name, Buffer.from(await file.arrayBuffer()))
				: await addTextLabel(text);
		const productId = Number(f.get('productId'));
		const n = productId ? await relink(productId, l.id, f.get('group') === '1') : 0;
		return json({ ok: true, label: { id: l.id, title: l.title }, products: n });
	} catch (e) {
		return json({ ok: false, error: (e as Error).message }, { status: 400 });
	}
};
