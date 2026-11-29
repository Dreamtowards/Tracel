/** Place labels by measured pixel width, independent of the visible time span. */
export function placeMarkerLabels(items: {id:string;x:number;width:number;iconWidth?:number}[], width:number, reservedRight=0) {
  const placed:{id:string;x:number;width:number;iconOnly:boolean}[]=[];
  const sorted=[...items].sort((a,b)=>a.x-b.x);
  function position(index:number, size:number) {
    const item=sorted[index];
    if(size>width-8-reservedRight) return;
    const limit=width-4-reservedRight-size;
    const right=item.x+4,left=item.x-size-4;
    const next=sorted[index+1];
    const candidates=(next && next.x<right+item.width+4?[left,right]:[right,left]).map(x=>Math.max(4,Math.min(limit,x)));
    return candidates.find(x=>placed.every(other=>other.id===item.id || x+size+4<=other.x || x>=other.x+other.width+4));
  }
  // Reserve compact symbols first so that long captions cannot displace another event.
  const byId=new Map<string,number>();
  for(const [index,item] of sorted.entries()) {
    const size=item.iconWidth??item.width;
    const x=position(index,size);
    if(x===undefined) continue;
    byId.set(item.id,index);
    placed.push({id:item.id,x,width:size,iconOnly:item.iconWidth!==undefined});
  }
  for(const label of placed) {
    if(!label.iconOnly) continue;
    const index=byId.get(label.id)!;
    const size=sorted[index].width;
    const x=position(index,size);
    if(x!==undefined) Object.assign(label,{x,width:size,iconOnly:false});
  }
  return placed;
}
