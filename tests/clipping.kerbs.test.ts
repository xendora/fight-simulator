import { describe } from "vitest";
import { neverClip } from "./support/clipping";

describe("no clipping, on the road and off it, over a kerb", () => neverClip("kerbs"));
