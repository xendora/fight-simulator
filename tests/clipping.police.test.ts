import { describe } from "vitest";
import { neverClip } from "./support/clipping";

describe("no clipping, with the police there", () => neverClip("police"));
