// Hand-built pixel glyphs for the Home title wordmark. Drawing the title as
// pixel art keeps the brand distinctive and crisp on every platform without
// relying on remote or locally installed display fonts; the real text stays
// in the <h1> for assistive tech.
const GLYPH_WIDTH = 5;
const GLYPH_HEIGHT = 7;
const LETTER_GAP = 1;

const GLYPHS: Record<string, readonly string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  C: [".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."],
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  F: ["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
  I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
};

function wordPath(word: string, startX: number): { d: string; width: number } {
  let cursor = startX;
  let d = "";
  for (const char of word) {
    const glyph = GLYPHS[char];
    if (!glyph) throw new Error(`missing pixel glyph for "${char}"`);
    for (let row = 0; row < GLYPH_HEIGHT; row++) {
      const line = glyph[row] ?? "";
      for (let col = 0; col < GLYPH_WIDTH; col++) {
        if (line[col] !== "#") continue;
        d += `M${cursor + col} ${row}h1v1h-1z`;
      }
    }
    cursor += GLYPH_WIDTH + LETTER_GAP;
  }
  return { d, width: cursor - LETTER_GAP - startX };
}

export const HOME_WORDMARK_TEXT = "CAFERIDE";

export function pixelWordmarkSvg(): string {
  const cafe = wordPath("CAFE", 0);
  const ride = wordPath("RIDE", cafe.width + LETTER_GAP);
  const width = cafe.width + LETTER_GAP + ride.width + 1;
  const height = GLYPH_HEIGHT + 1;
  const all = `${cafe.d}${ride.d}`;
  return `
    <svg class="home-wordmark-svg" viewBox="0 0 ${width} ${height}"
      aria-hidden="true" focusable="false" shape-rendering="crispEdges">
      <path d="${all}" transform="translate(1 1)" fill="#04070d"/>
      <path d="${all}" transform="translate(0.5 0.5)" fill="#16233b"/>
      <path class="home-wordmark-cafe" d="${cafe.d}" fill="#f1e4cf"/>
      <path class="home-wordmark-ride" d="${ride.d}" fill="#f6c85f"/>
    </svg>`;
}
