export const attendanceActions = ["START", "BREAK", "RESUME", "END"] as const;
export type AttendanceAction = (typeof attendanceActions)[number];
export type AttendanceState = "OFF_DUTY" | "WORKING" | "ON_BREAK";

const transitions: Record<
  AttendanceState,
  Partial<Record<AttendanceAction, AttendanceState>>
> = {
  OFF_DUTY: { START: "WORKING" },
  WORKING: { BREAK: "ON_BREAK", END: "OFF_DUTY" },
  ON_BREAK: { RESUME: "WORKING", END: "OFF_DUTY" },
};

export function attendanceStateAfter(
  action: AttendanceAction | undefined,
): AttendanceState {
  switch (action) {
    case "START":
    case "RESUME":
      return "WORKING";
    case "BREAK":
      return "ON_BREAK";
    default:
      return "OFF_DUTY";
  }
}

export function attendanceTransition(
  state: AttendanceState,
  action: AttendanceAction,
) {
  return transitions[state][action];
}
