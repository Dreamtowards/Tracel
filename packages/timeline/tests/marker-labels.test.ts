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

test("compact event symbols survive when both captions cannot fit", () => {
  const markers = [
    {id:"reset", x:44, width:63, iconWidth:12},
    {id:"expiry", x:48, width:75, iconWidth:12},
  ];
  const labels = placeMarkerLabels(markers, 96, 18);
  assert.equal(labels.length, 2);
  assert.ok(labels.some(label => label.iconOnly));
  assert.ok(labels[0].x + labels[0].width + 4 <= labels[1].x);
  assert.ok(labels[1].x + labels[1].width <= 74);
  assert.ok(placeMarkerLabels(markers.map((marker,i)=>({...marker,x:100+i*140})), 400)
    .every(label=>!label.iconOnly));
});
