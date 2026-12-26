import {useCallback,useLayoutEffect,useRef,useState} from 'react';

const FOLLOW_DISTANCE=56;

/**
 * Follow a growing log until the reader scrolls away from its end. Keep the
 * reader's viewport stable while messages stream in, and provide an explicit
 * way to return to the end. All contents stay mounted.
 */
export function useFollowScroll({enabled=true,resetKey}:{enabled?:boolean;resetKey?:unknown}={}){
 const ref=useRef<HTMLDivElement>(null),contentRef=useRef<HTMLDivElement>(null);
 const following=useRef(true);
 const lastTop=useRef(0);
 const [newContent,setNewContent]=useState(false);
 const scrollToEnd=useCallback(()=>{
  const element=ref.current;
  if(element?.clientHeight){element.scrollTop=element.scrollHeight;lastTop.current=element.scrollTop;}
 },[]);
 const followLatest=useCallback(()=>{
  if(!enabled)return;
  following.current=true;
  scrollToEnd();
  setNewContent(false);
  requestAnimationFrame(()=>{if(following.current)scrollToEnd()});
 },[enabled,scrollToEnd]);
 const onScroll=useCallback(()=>{
  const element=ref.current;
  if(!enabled||!element?.clientHeight)return;
  const top=element.scrollTop;
  const nearEnd=element.scrollHeight-element.clientHeight-top<=FOLLOW_DISTANCE;
  // A growing reply can briefly increase scrollHeight before its ResizeObserver
  // runs. Do not interpret that stationary position as the reader scrolling away.
  const movedUp=top<lastTop.current-1;
  following.current=nearEnd||(following.current&&!movedUp);
  lastTop.current=top;
  if(following.current)setNewContent(false);
 },[enabled]);
 const onNewContent=useCallback(()=>{
  if(!enabled||!ref.current?.clientHeight)return;
  if(following.current){scrollToEnd();setNewContent(false)}
  else setNewContent(true);
 },[enabled,scrollToEnd]);
 useLayoutEffect(()=>{
  following.current=true;
  setNewContent(false);
  if(!enabled)return;
  scrollToEnd();
  const element=ref.current,content=contentRef.current;
  if(!element||typeof ResizeObserver==='undefined')return;
  const observer=new ResizeObserver(()=>{
   if(following.current)scrollToEnd();
  });
  observer.observe(element);
  if(content)observer.observe(content);
  return()=>observer.disconnect();
 },[enabled,resetKey,scrollToEnd]);
 return {ref,contentRef,onScroll,onNewContent,followLatest,newContent:enabled&&newContent};
}
