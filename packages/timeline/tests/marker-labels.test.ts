import test from "node:test";
import assert from "node:assert/strict";
import {placeMarkerLabels} from "../src/markerLabels";
test("marker labels stay visible whenever measured text fits, with edge and scale avoidance",()=>{
  const labels=placeMarkerLabels([{id:"reset",x:30,width:60},{id:"expiry",x:250,width:90}],400,40);
  assert.equal(labels.length,2);
  const neighbors=placeMarkerLabels([{id:"automatic",x:250,width:40},{id:"credit",x:270,width:55}],400,40);
  assert.equal(neighbors.length,2);
  const edge=placeMarkerLabels([{id:"edge",x:390,width:90}],400,40)[0];
  assert.ok(edge.x+edge.width<=356);
  const crowded=placeMarkerLabels([{id:"a",x:20,width:80},{id:"b",x:30,width:80},{id:"c",x:240,width:80}],360,20);
  assert.ok(crowded.length>=2);
  for(let i=0;i<crowded.length;i++)for(let j=i+1;j<crowded.length;j++)
    assert.ok(crowded[i].x+crowded[i].width+4<=crowded[j].x || crowded[j].x+crowded[j].width+4<=crowded[i].x);
});
