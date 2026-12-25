import { describe } from "vitest";
import { neverClip } from "./support/clipping";

describe("no clipping, among loose bricks and broken brick walls", () => neverClip("brickwork"));
