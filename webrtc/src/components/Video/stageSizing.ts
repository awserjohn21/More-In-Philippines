/**
 * How the room's stage divides between the document column and the video column.
 *
 * Extracted from `SessionPage` because it is the kind of rule that is easy to get subtly
 * wrong and impossible to notice: it emits flex values, so a mistake shows up as a slightly
 * odd layout rather than an error. It shipped once returning the narrow-rail cap even when no
 * document was on the stage, which left participants in a 300px box beside empty space. As a
 * pure function it can be asserted directly.
 */
export type StageLayout = "auto" | "split" | "document";

export interface StageInputs {
  /** Whether the document column is rendering at all. */
  docOnStage: boolean;
  stageLayout: StageLayout;
  isScreenSharing: boolean;
}

export interface StageSizing {
  /** `flexGrow` for the document column. */
  doc: number;
  /** `flexGrow` for the video column. */
  video: number;
  /**
   * Whether the video column is a fixed side strip rather than a growing column. Only ever
   * true when something else is genuinely occupying the stage — otherwise the cap applies to
   * a column that has the whole stage to itself.
   */
  videoRail: boolean;
}

export function resolveStageSizing({ docOnStage, stageLayout, isScreenSharing }: StageInputs): StageSizing {
  // Nothing to share the stage with, so video takes all of it — whatever the layout says.
  // The layout choice only means anything once there are two things to divide between.
  if (!docOnStage) return { doc: 0, video: 1, videoRail: false };
  if (stageLayout === "document") return { doc: 1, video: 0, videoRail: true };
  if (stageLayout === "split") return { doc: 1, video: 1, videoRail: false };
  // `auto` follows whatever is being looked at: a shared screen dominates, and a presented
  // document dominates while dropping the participants to a rail beside it.
  return isScreenSharing
    ? { doc: 1, video: 3, videoRail: false }
    : { doc: 3, video: 1, videoRail: true };
}
