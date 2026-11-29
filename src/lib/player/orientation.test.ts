import { describe, expect, it } from "vitest";
import { heldOrientation } from "./orientation.ts";

describe("heldOrientation", () => {
	it("reads an upright phone as portrait, either way up", () => {
		expect(heldOrientation({ x: 0.4, y: 9.7 })).toBe("portrait");
		expect(heldOrientation({ x: -0.4, y: -9.7 })).toBe("portrait");
	});

	it("reads a phone on either side as landscape", () => {
		expect(heldOrientation({ x: 9.6, y: 1 })).toBe("landscape");
		expect(heldOrientation({ x: -9.6, y: -1 })).toBe("landscape");
	});

	it("reads a phone lying flat or mid-turn as neither", () => {
		expect(heldOrientation({ x: 0.2, y: 0.3 })).toBeNull();
		expect(heldOrientation({ x: 6.9, y: 6.9 })).toBeNull();
	});

	it("reads no sensor as neither", () => {
		expect(heldOrientation(null)).toBeNull();
		expect(heldOrientation({ x: null, y: null })).toBeNull();
	});
});
