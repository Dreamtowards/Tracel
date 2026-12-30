// PDH and DXGI can spell the same hexadecimal LUID with different casing.
export const gpuIdentity = (id: string) => id.toLowerCase();

const engineColors = ["#54bdd6", "#ae9bdd", "#83bc68", "#d783c3", "#5485df", "#d4ab72"];

export function gpuEngineColor(id: string) {
  const number = Number(id);
  const index = Number.isSafeInteger(number) && number >= 0 ? number
    : Array.from(id).reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0, 0);
  return engineColors[index % engineColors.length];
}
