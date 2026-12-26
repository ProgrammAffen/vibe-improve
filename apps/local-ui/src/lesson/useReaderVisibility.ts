import {useEffect,useRef,useState} from 'react';

/** Mount expensive previews only on approach to the reading viewport.
 * Once visited, keep the reader alive (including playback, position and notes).
 * A focused or explicitly expanded reader can start immediately.
 */
export function useReaderVisibility(expanded?: boolean){
 const ref=useRef<HTMLDivElement>(null);
 const [visited,setVisited]=useState(Boolean(expanded));
 const activate=()=>setVisited(true);
 useEffect(()=>{
  if(visited)return;
  if(expanded){setVisited(true);return;}
  const element=ref.current;
  if(!element||typeof IntersectionObserver==='undefined'){setVisited(true);return;}
  const observer=new IntersectionObserver(entries=>{
   if(entries.some(entry=>entry.isIntersecting)){setVisited(true);observer.disconnect();}
  },{rootMargin:'420px 0px'});
  observer.observe(element);
  return()=>observer.disconnect();
 },[visited,expanded]);
 return {ref,visited:visited||Boolean(expanded),activate};
}
