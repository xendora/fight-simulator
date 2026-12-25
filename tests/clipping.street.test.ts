import { describe } from "vitest";
import { neverClip } from "./support/clipping";

describe("no clipping, among cars, crates, drums and benches", () => neverClip("street"));
