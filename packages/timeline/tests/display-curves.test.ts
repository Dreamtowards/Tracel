import test from "node:test";
import assert from "node:assert/strict";
import {metricDisplayValue,metricDisplayMean,type MetricSample} from "../src/model";
test("display curves share exact hover and bin values without overshooting measured endpoints",()=>{
  const sample:MetricSample={time:0,end:100,subject:{kind:"system",id:"display"},values:{cpu:80},interpolation:{kind:"linear",endTime:100,endValues:{cpu:40}}};
  assert.equal(metricDisplayValue(sample,"cpu",25),70);
  assert.equal(metricDisplayMean(sample,"cpu",0,50),70);
  sample.interpolation!.kind="smooth";
  assert.equal(metricDisplayValue(sample,"cpu",25),73.75);
  assert.equal(metricDisplayMean(sample,"cpu",0,50),72.5);
  assert.equal(metricDisplayMean(sample,"cpu",0,100),60);
  for(let time=-10;time<=110;time++)assert.ok(metricDisplayValue(sample,"cpu",time)!>=40 && metricDisplayValue(sample,"cpu",time)!<=80);
  const held={...sample,interpolation:undefined};
  assert.equal(metricDisplayValue(held,"cpu",90),80);
  assert.equal(metricDisplayMean(held,"cpu",0,100),80);
});
