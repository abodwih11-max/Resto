// Kept free of heavy imports: the "new restaurant" form uses it in the browser.

/** Suggests a restaurant link from a Latin name: "Abu Ali Grill!" -> "abu-ali-grill". */
export function suggestSlug(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}
