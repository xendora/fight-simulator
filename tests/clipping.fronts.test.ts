import { describe } from "vitest";
import { neverClip } from "./support/clipping";

describe("no clipping, along fronts with awnings and drainpipes on them", () => neverClip("fronts"));
