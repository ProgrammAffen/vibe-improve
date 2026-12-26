export type ImeKey={key:string;isComposing?:boolean;keyCode?:number;which?:number};
export type ImeInput={inputType?:string;isComposing?:boolean;preventDefault:()=>void};

export function createImeGuard(now:()=>number=()=>performance.now()){
 let composing=false,confirmingEnter=false,endedAt=Number.NEGATIVE_INFINITY,releasedBeforeEnd=false;
 const active=(event?:Partial<ImeKey>)=>composing||event?.isComposing===true||event?.keyCode===229||event?.which===229;
 const nearEnd=()=>now()-endedAt<120;
 return {
  start(){composing=true;endedAt=Number.NEGATIVE_INFINITY;releasedBeforeEnd=false},
  end(){composing=false;endedAt=now()},
  active,
  keyDown(event:ImeKey){
   if(event.key!=='Enter'){
    if(!active(event)){endedAt=Number.NEGATIVE_INFINITY;releasedBeforeEnd=false}
    return active(event);
   }
   // WebKit can finish composition before delivering its confirmation keydown.
   const blocked=active(event)||confirmingEnter||nearEnd()&&!releasedBeforeEnd;
   if(blocked)confirmingEnter=true;
   else {endedAt=Number.NEGATIVE_INFINITY;releasedBeforeEnd=false}
   return blocked;
  },
  keyUp(event:ImeKey){
   if(event.key==='Enter'||event.keyCode===229||event.which===229){
    // Sometimes compositionend arrives only after its confirmation key is released.
    // In that order, the next distinct Enter still has its normal behavior.
    if(confirmingEnter&&composing)releasedBeforeEnd=true;
    confirmingEnter=false;endedAt=Number.NEGATIVE_INFINITY;
   }
  },
  beforeInput(event:ImeInput){
   // Protect native default editing as well as app shortcuts. Never suppress the
   // composition text itself (insertCompositionText / insertFromComposition / insertText).
   const lineBreak=event.inputType==='insertParagraph'||event.inputType==='insertLineBreak';
   const blocked=lineBreak&&(active(event)||confirmingEnter||nearEnd());
   if(blocked)event.preventDefault();
   return blocked;
  },
  reset(){composing=false;confirmingEnter=false;endedAt=Number.NEGATIVE_INFINITY;releasedBeforeEnd=false}
 };
}

export type ImeGuard=ReturnType<typeof createImeGuard>;

/** React's synthesized beforeinput can omit native inputType; attach a real
 * listener so WebKit insertLineBreak/insertParagraph cannot escape the guard. */
export function listenImeBeforeInput(element:EventTarget,guard:ImeGuard){
 const beforeInput=(event:Event)=>guard.beforeInput(event as InputEvent);
 element.addEventListener('beforeinput',beforeInput);
 return ()=>element.removeEventListener('beforeinput',beforeInput);
}
