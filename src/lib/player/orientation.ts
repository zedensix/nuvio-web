/** How the phone is physically held, read off gravity in the device's own axes. */
export type HeldOrientation = "portrait" | "landscape";

// Gravity is 9.8 m/s² on the axis pointing down: one axis must clearly
// dominate, so a phone lying flat or mid-turn reads as neither.
const MIN_GRAVITY = 6;
const DOMINANCE = 2;

export function heldOrientation(
	gravity: { x: number | null; y: number | null } | null,
): HeldOrientation | null {
	if (gravity?.x == null || gravity.y == null) {
		return null;
	}
	const sideways = Math.abs(gravity.x);
	const upright = Math.abs(gravity.y);
	if (sideways > MIN_GRAVITY && sideways > upright * DOMINANCE) {
		return "landscape";
	}
	if (upright > MIN_GRAVITY && upright > sideways * DOMINANCE) {
		return "portrait";
	}
	return null;
}
