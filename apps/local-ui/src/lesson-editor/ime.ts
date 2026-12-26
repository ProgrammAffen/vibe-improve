import type {EditorProps} from '@tiptap/pm/view';
import {createImeGuard} from '../planning/input';

/**
 * Feed composition events into a guard before ProseMirror's keymap. Safari/
 * WKWebView can deliver compositionend before the confirming Enter keydown;
 * preventing only the keymap would still allow a native paragraph insertion.
 */
export function createRichEditorIme(guard=createImeGuard()){
 const events:NonNullable<EditorProps['handleDOMEvents']>={
  compositionstart(){guard.start();return false},
  compositionend(){guard.end();return false},
  keydown(_view,event){
   const composing=guard.active(event);
   const blocked=guard.keyDown(event);
   // Never let an editor Enter or IME key bubble into a surrounding submit handler.
   if(event.key==='Enter'||composing)event.stopPropagation();
   if(event.key!=='Enter')return false;
   if(blocked&&!composing)event.preventDefault();
   // Bypass editor shortcuts/splits, but let the OS commit the marked text.
   return blocked;
  },
  keyup(_view,event){guard.keyUp(event);return false},
  beforeinput(_view,event){return guard.beforeInput(event as InputEvent)},
  blur(){guard.reset();return false}
 };
 return events;
}
