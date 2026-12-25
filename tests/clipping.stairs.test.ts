import { describe } from "vitest";
import { neverClip } from "./support/clipping";

describe("no clipping, on a flight of stairs", () => neverClip("stairs"));
