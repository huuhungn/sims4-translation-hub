export type TreemapRect<T> = { item: T; x: number; y: number; width: number; height: number };

/**
 * Squarified treemap (Bruls, Huizing, van Wijk) in percent of a box of the given aspect (width / height).
 * Items must be sorted by value, largest first, and have a value above zero.
 */
export function squarify<T extends { value: number }>(items: T[], aspect: number): Array<TreemapRect<T>> {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) return [];
  const scale = aspect / total;
  const out: Array<TreemapRect<T>> = [];
  let [x, y, width, height] = [0, 0, aspect, 1];

  const worst = (row: T[], side: number) => {
    const area = row.reduce((sum, item) => sum + item.value * scale, 0);
    const areas = row.map((item) => item.value * scale);
    return Math.max((side * side * Math.max(...areas)) / (area * area), (area * area) / (side * side * Math.min(...areas)));
  };

  let index = 0;
  while (index < items.length) {
    const side = Math.min(width, height);
    const row = [items[index++]];
    while (index < items.length && worst([...row, items[index]], side) <= worst(row, side)) row.push(items[index++]);
    const thickness = row.reduce((sum, item) => sum + item.value * scale, 0) / side;
    let offset = 0;
    for (const item of row) {
      const length = (item.value * scale) / thickness;
      out.push(
        width >= height
          ? { item, x, y: y + offset, width: thickness, height: length }
          : { item, x: x + offset, y, width: length, height: thickness },
      );
      offset += length;
    }
    if (width >= height) {
      x += thickness;
      width -= thickness;
    } else {
      y += thickness;
      height -= thickness;
    }
  }
  return out.map((rect) => ({
    item: rect.item,
    x: (rect.x / aspect) * 100,
    y: rect.y * 100,
    width: (rect.width / aspect) * 100,
    height: rect.height * 100,
  }));
}
