import { productsWithoutEan } from '$lib/server/wms';

export const load = async () => ({ products: await productsWithoutEan() });
