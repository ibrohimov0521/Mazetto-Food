const directions = {
  "sharp left":"Keskin chapga buriling", left:"Chapga buriling", "slight left":"Biroz chapga buriling",
  "sharp right":"Keskin o‘ngga buriling", right:"O‘ngga buriling", "slight right":"Biroz o‘ngga buriling",
  uturn:"Orqaga qayriling", straight:"To‘g‘riga davom eting",
};
const circles = new Set(["roundabout","rotary","roundabout turn","exit roundabout","exit rotary"]);
const turns = new Set(["turn","continue","fork","end of road","merge","on ramp","off ramp"]);

/**
 * OSRM gives distance from each maneuver to the next. The first "depart"
 * distance therefore leads to the first maneuver from the planned origin.
 * Do not use a straight-line estimate or read past the first destination.
 * @param {readonly {type:string, modifier?:string, name?:string, distanceMeters:number}[] | undefined} steps
 */
export function nextCourierManeuver(steps) {
  if (!Array.isArray(steps) || steps.length < 2 || steps[0]?.type !== "depart") return null;
  let distance = 0;
  for (const [index, step] of steps.entries()) {
    if (!step || typeof step.type !== "string" || !Number.isFinite(step.distanceMeters) || step.distanceMeters < 0) return null;
    if (index && step.type === "depart") return null;
    const instruction = step.type === "arrive" ? "Manzilga yetib borasiz" :
      circles.has(step.type) ? "Aylanma chorrahada marshrut bo‘yicha yuring" :
      turns.has(step.type) && step.modifier && Object.hasOwn(directions,step.modifier) ? directions[step.modifier] : null;
    if (instruction) {
      const street = typeof step.name === "string" ? step.name.trim().slice(0,120) : "";
      return {instruction, distanceMeters:distance, street};
    }
    // Avoid skipping over provider maneuvers whose meaning we don't know.
    if (index && step.type !== "new name" && step.type !== "notification") return null;
    distance += step.distanceMeters;
  }
  return null;
}

/** @param {readonly (number | undefined)[] | null | undefined} point */
export function externalCourierDirections(point) {
  if (!Array.isArray(point) || point.length !== 2) return null;
  const [lat,lng] = point;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat)>90 || Math.abs(lng)>180) return null;
  // Deliberately no origin, customer name, order number, or multi-stop data.
  const query = new URLSearchParams({api:"1",destination:lat+","+lng,travelmode:"driving",dir_action:"navigate"});
  return "https://www.google.com/maps/dir/?"+query;
}

/** @param {string | null | undefined} input */
export function courierCallHref(input) {
  const number = input?.replace(/[\s()-]/g,"");
  return number && /^\+?[0-9]{7,15}$/.test(number) ? "tel:"+number : null;
}
