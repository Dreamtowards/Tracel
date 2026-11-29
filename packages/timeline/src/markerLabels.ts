/** Place labels by measured pixel width, independent of the visible time span. */
export function placeMarkerLabels(items: {id:string;x:number;width:number}[], width:number, reservedRight=0) {
  const placed:{id:string;x:number;width:number}[]=[];
  const sorted=[...items].sort((a,b)=>a.x-b.x);
  for(const [index,item] of sorted.entries()) {
    if(item.width>width-8-reservedRight) continue;
    const limit=width-4-reservedRight-item.width;
    const right=item.x+4,left=item.x-item.width-4;
    // Give close adjacent markers opposite sides before hiding either label.
    const next=sorted[index+1];
    const candidates=(next && next.x<right+item.width+4?[left,right]:[right,left]).map(x=>Math.max(4,Math.min(limit,x)));
    const x=candidates.find(x=>placed.every(other=>x+item.width+4<=other.x || x>=other.x+other.width+4));
    if(x!==undefined) placed.push({...item,x});
  }
  return placed;
}
