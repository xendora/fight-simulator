import { describe } from "vitest";
import { neverClip } from "./support/clipping";

describe("no clipping, in a room, and upstairs on a floor slab", () => neverClip("indoors"));
