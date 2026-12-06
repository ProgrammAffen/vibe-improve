import type {ResourceImport,ResourceItem} from '../resources/service';
import {resourceKey} from '../resources/service';
import type {LessonBlock,LessonRecord,LessonSource} from './types';

type Reference={blockId:string;source:LessonSource};

/** An import reports the actual accepted IDs, including a reselected existing file.
 * Older native bridges only report counts; in that case use the newly observed items. */
export function selectedLessonMaterials(report:ResourceImport,items:ResourceItem[],before:ReadonlySet<string>):ResourceItem[] {
  if(!report.selected)return items.filter(item=>!item.removed&&!before.has(resourceKey(item)));
  const byKey=new Map(items.filter(item=>!item.removed).map(item=>[resourceKey(item),item]));
  return [...new Set(report.selected.map(resourceKey))].flatMap(key=>{
    const item=byKey.get(key);return item?[item]:[];
  });
}

/** Attachments become material references only when the user sends the question.
 * Preserve all existing historical references; never silently evict one to fit a new draft. */
export function lessonQuestionReferences(blocks:LessonBlock[],owner:string,previous:LessonRecord|undefined,quote:Reference|null,attachments:string[]) {
  const byId=new Map(blocks.map(block=>[block.id,block]));
  if(!byId.has(owner)||(quote&&!byId.has(quote.blockId))||attachments.some(id=>!byId.get(id)?.resource))
    throw Error('LESSON_REFERENCE_UNAVAILABLE');
  const references:Reference[]=[...(previous?.references??[])];
  const primarySource=quote?.blockId===owner&&!previous?.source?quote.source:undefined;
  function append(reference:Reference) {
    if(!references.some(value=>JSON.stringify(value)===JSON.stringify(reference)))references.push(reference);
  }
  if(quote&&!primarySource)append(quote);
  for(const id of attachments) {
    if(id!==owner&&id!==quote?.blockId&&!references.some(value=>value.blockId===id))append({blockId:id,source:{quote:''}});
  }
  if(references.length>30)throw Error('LESSON_REFERENCE_LIMIT');
  return {primarySource,references};
}
