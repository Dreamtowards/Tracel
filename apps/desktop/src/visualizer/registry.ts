import type { VisualizerScene } from "./types";
import { HalofluxScene } from "./scenes/haloflux";
import { SpectralHorizonScene } from "./scenes/spectralRibbon";

// Register future music visualization scenes here.
export const VISUALIZER_SCENES: readonly VisualizerScene<any>[] = [
  HalofluxScene,
  SpectralHorizonScene,
];

export function getVisualizerScene(id: string): VisualizerScene<any> {
  return (
    VISUALIZER_SCENES.find((scene) => scene.id === id) ?? VISUALIZER_SCENES[0]
  );
}
