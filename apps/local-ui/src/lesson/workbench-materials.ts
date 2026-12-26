import type {ResourceImport,ResourceItem} from '../resources/service';
import {resourceKey} from '../resources/service';
import type {LessonBlock,LessonRecord,LessonSource} from './types';

type Reference={blockId:string;source:LessonSource};

/** A gallery is rendered as one material card, so its remove command owns all
 * the images in that card (including their individual notes and threads). */
export function lessonBlockRemovalIds(blocks:LessonBlock[],id:string):Set<string> {
  const target=blocks.find(block=>block.id===id);
  return new Set(target ? blocks.filter(block=>block.id===id ||
    !!target.galleryId && block.galleryId===target.galleryId && block.kind==='resource').map(block=>block.id) : []);
}

/** Remove document placements, never resource-library originals. References
 * from surviving records must not point at missing block IDs. */
export function removeLessonBlocks(blocks:LessonBlock[],ids:ReadonlySet<string>):LessonBlock[] {
  if(!blocks.some(block=>ids.has(block.id)))return blocks;
  return blocks.filter(block=>!ids.has(block.id)).map(block=>{
    if(!block.records.some(record=>record.references?.some(reference=>ids.has(reference.blockId))))return block;
    return {...block,records:block.records.map(record=>record.references?.some(reference=>ids.has(reference.blockId))?
      {...record,references:record.references.filter(reference=>!ids.has(reference.blockId))}:record)};
  });
}

/** Switch only this placement to a user-selected current source version.
 * The block identity, notes, questions and other placements remain intact. */
export function refreshLessonBlockResource(blocks:LessonBlock[],blockId:string,
  original:NonNullable<LessonBlock['resource']>,updated:NonNullable<LessonBlock['resource']>):LessonBlock[] {
  const key=resourceKey(original);
  if(resourceKey(updated)===key||!blocks.some(block=>block.id===blockId&&block.resource&&resourceKey(block.resource)===key))return blocks;
  return blocks.map(block=>block.id===blockId&&block.resource&&resourceKey(block.resource)===key?
    {...block,resource:{id:updated.id,version:updated.version}}:block);
}

export type LessonMaterialBaseline={existing:boolean;scoped:boolean;inherited:boolean};

/** A saved document is authoritative about which cards it contains. The first
 * scoped and inherited library snapshots may arrive after the workspace read;
 * treat each as its initial baseline, not as newly inserted materials. */
export function rememberInitialMaterialSources(baseline:LessonMaterialBaseline,known:Set<string>,
  scoped:ResourceItem[]|undefined,inherited:ResourceItem[]|undefined) {
  if(!baseline.existing)return;
  if(!baseline.scoped&&scoped!==undefined){
    scoped.forEach(item=>known.add(resourceKey(item)));
    baseline.scoped=true;
  }
  if(!baseline.inherited&&inherited!==undefined){
    inherited.forEach(item=>known.add(resourceKey(item)));
    baseline.inherited=true;
  }
}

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
