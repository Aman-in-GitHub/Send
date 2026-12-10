import { encode, QrCodeDataType } from "uqr";

export function renderQr(text: string): string {
  const { data, types, size } = encode(text, { ecc: "M", border: 0 });
  const shapes: string[] = [];

  for (const [x, y] of [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ] as const) {
    shapes.push(
      `<rect x="${x + 0.5}" y="${y + 0.5}" width="6" height="6" rx="1.9" fill="none" stroke="currentColor"/>`,
      `<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="0.9"/>`,
    );
  }

  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark && types[y]?.[x] !== QrCodeDataType.Position) {
        shapes.push(`<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.43"/>`);
      }
    });
  });

  return `<svg viewBox="-0.5 -0.5 ${size + 1} ${size + 1}" fill="currentColor" role="img" aria-label="QR code of the share link">${shapes.join("")}</svg>`;
}
