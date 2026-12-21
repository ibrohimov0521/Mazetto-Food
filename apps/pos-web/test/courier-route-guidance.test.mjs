import assert from "node:assert/strict";
import test from "node:test";
import { nextCourierManeuver,externalCourierDirections,courierCallHref } from "../components/courier/courier-route-guidance.mjs";

test("distance to next turn uses preceding OSRM segments, not the turn segment",()=>{
  const turn=nextCourierManeuver([{type:"depart",distanceMeters:90},{type:"new name",distanceMeters:40},
    {type:"turn",modifier:"right",name:"Sergeli",distanceMeters:345},{type:"arrive",distanceMeters:0},
    {type:"depart",distanceMeters:140},{type:"turn",modifier:"left",distanceMeters:740}]);
  assert.deepEqual(turn,{instruction:"O‘ngga buriling",distanceMeters:130,street:"Sergeli"});
});
test("the current leg ends on arrival and unsupported or missing route details do not invent a turn",()=>{
  const depart={type:"depart",distanceMeters:30};
  assert.deepEqual(nextCourierManeuver([depart,{type:"arrive",distanceMeters:0},{type:"depart",distanceMeters:100}]),
    {instruction:"Manzilga yetib borasiz",distanceMeters:30,street:""});
  assert.equal(nextCourierManeuver([depart,{type:"unknown",distanceMeters:20},{type:"turn",modifier:"right",distanceMeters:1}]),null);
  assert.equal(nextCourierManeuver([depart,{type:"turn",modifier:"right",distanceMeters:-1}]),null);
  assert.equal(nextCourierManeuver(undefined),null);
});
test("external actions use only the selected destination coordinates or a regular phone number",()=>{
  const directions=new URL(externalCourierDirections([41.22,69.2]));
  assert.equal(directions.hostname,"www.google.com");
  assert.deepEqual(Object.fromEntries(directions.searchParams),{api:"1",destination:"41.22,69.2",travelmode:"driving",dir_action:"navigate"});
  assert.equal(externalCourierDirections([90.01,69]),null);
  assert.equal(courierCallHref("+998 (90) 000-00-00"),"tel:+998900000000");
  assert.equal(courierCallHref("javascript:alert(1)"),null);
});
