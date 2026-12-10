export type Pt = { x: number; y: number };

/** Ancre de path : poignées absolues (hIn / hOut absentes = coin). */
export type Anchor = {
  p: Pt;
  hIn?: Pt;
  hOut?: Pt;
};

export type VecTool =
  | "select"
  | "rect"
  | "ellipse"
  | "line"
  | "polygon"
  | "pen"
  | "text";

type MetaBase = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
};

type StyleBase = MetaBase & {
  fill: string;
  stroke: string;
  strokeWidth: number;
};

export type RectShape = StyleBase & {
  kind: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  rx: number;
};

export type EllipseShape = StyleBase & {
  kind: "ellipse";
  x: number;
  y: number;
  w: number;
  h: number;
};

export type PathShape = StyleBase & {
  kind: "path";
  anchors: Anchor[];
  closed: boolean;
  /** Si défini, prioritaire pour rendu/export (ex. composé evenodd). */
  overrideD?: string;
  fillRule?: "nonzero" | "evenodd";
};

export type TextShape = MetaBase & {
  kind: "text";
  x: number;
  y: number;
  text: string;
  fill: string;
  fontSize: number;
};

export type VecShape = RectShape | EllipseShape | PathShape | TextShape;

export type BBox = { x: number; y: number; w: number; h: number };

export type HandleId =
  | "nw"
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w";

export type { AiVectorStyleId as AiVectorStyle } from "./styles";
