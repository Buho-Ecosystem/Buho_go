/**
 * How products look at the till: the icon a product or a category can carry,
 * and the colour a category gives its tiles.
 *
 * The icons are a short, chosen list, picked by looking, never by typing.
 * All of them ship with the app (the bundled icon set), so the till shows
 * them offline. A colour is stored by its name, never as a value, so the
 * palette can change without touching a catalog.
 *
 * Pure: no store, no Vue.
 */
export const KIOSK_ICON_GROUPS = Object.freeze([
  { label: 'Drinks', icons: ['coffee', 'cup', 'mug', 'bottle', 'beer', 'glass-full', 'glass-cocktail', 'milk'] },
  { label: 'Food', icons: ['bread', 'baguette', 'cake', 'cookie', 'ice-cream-2', 'candy', 'pizza', 'burger', 'sausage', 'soup', 'salad', 'bowl-chopsticks', 'meat', 'fish', 'egg', 'cheese', 'apple', 'carrot', 'lemon', 'cherry'] },
  { label: 'Shop', icons: ['shopping-bag', 'basket', 'gift', 'tag', 'shirt', 'hanger', 'shoe', 'book', 'flower', 'plant', 'diamond', 'perfume', 'sunglasses', 'device-mobile'] },
  { label: 'Services', icons: ['scissors', 'razor', 'massage', 'barbell', 'bath', 'wash', 'car', 'bike', 'ticket', 'music', 'camera', 'tool', 'hammer', 'brush', 'paw', 'bed'] },
  { label: 'Other', icons: ['package', 'box', 'star', 'heart', 'leaf', 'pill', 'home', 'category'] },
]);

/** What a product without an icon of its own shows. */
export const DEFAULT_KIOSK_ICON = 'package';

const KNOWN = new Set(KIOSK_ICON_GROUPS.flatMap((group) => group.icons));

/** An icon from the list, or '' for anything else: a catalog never names an icon the app cannot draw. */
export const kioskIcon = (value) => (KNOWN.has(value) ? value : '');

/** The colours a category can give its tiles, by name. Soft, with ink on top in both themes. */
export const KIOSK_TILE_COLORS = Object.freeze({
  honey: '#F3E3B5',
  sage: '#D6E6DA',
  clay: '#F0D9CC',
  sky: '#D7E3EE',
  lilac: '#E3DCEF',
  sand: '#E9E1CC',
});

/** A colour's name from the list, or '' for anything else. */
export const kioskTileColor = (value) => (Object.hasOwn(KIOSK_TILE_COLORS, value) ? value : '');

/** A category's look, cleaned: `{ icon?, color? }`, or null when it has neither. */
export function normalizeCategoryStyle(value) {
  const icon = kioskIcon(value?.icon), color = kioskTileColor(value?.color);
  if (!icon && !color) return null;
  return { ...(icon && { icon }), ...(color && { color }) };
}

/**
 * What a product, or a basket line of it, shows: its own icon, else its
 * category's, else the box; and its category's colour as a CSS value ('' for none).
 * @param {{ icon?: string, category?: string }} product
 * @param {Record<string, { icon?: string, color?: string }>} [categoryStyles]
 */
export function kioskLook(product, categoryStyles = {}) {
  const style = categoryStyles?.[product?.category] || {};
  return {
    icon: kioskIcon(product?.icon) || kioskIcon(style.icon) || DEFAULT_KIOSK_ICON,
    color: KIOSK_TILE_COLORS[kioskTileColor(style.color)] || '',
  };
}
