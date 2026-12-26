import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { Editor, JSONContent } from "@tiptap/core";
import {
  ArrowDown,
  ArrowLeft,
  Bot,
  Check,
  CircleCheck,
  ClipboardCheck,
  Copy,
  ChevronDown,
  ChevronRight,
  Clock3,
  Download,
  Ellipsis,
  File,
  Film,
  FolderOpen,
  Headphones,
  House,
  Image as ImageIcon,
  Link2,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Images,
  FileText,
  LoaderCircle,
  MessageCircle,
  Paperclip,
  Plus,
  Send,
  Settings2,
  Sparkles,
  Square,
  StickyNote,
  Target,
  Undo2,
  UserRound,
  X,
} from "lucide-react";
import type {MapTheme} from '../../../../packages/map-layout/index.mjs';
import type {
  RouteChapter,
  RouteNode,
} from "../../../../packages/domain/route-validation.mjs";
import type {
  AgentOptions,
  PlanningState,
} from "../../../../packages/domain/planning.mjs";
import { translate, type Language } from "../i18n";
import { PROVIDERS, type ProviderId } from "../agents/domain";
import { planningService } from "../planning/service";
import { createImeGuard, listenImeBeforeInput } from "../planning/input";
import {
  resourceKey,
  resourceMessage,
  resourceService,
  useResourceBindings,
  useResourceList,
  type ResourceItem,
  type ResourceImport,
  type LessonFileKind,
} from "../resources/service";
import {
  RichEditor,
  RichEditorToolbar,
  markdownDocument,
  selectedEditorText,
  ContinuousLessonEditor,
  lessonBlocksMarkdown,
  removeEmptyCanvasText,
  type ContinuousLessonEditorHandle,
  type LessonCanvasInsertion,
} from "../lesson-editor";
import LessonResource, {LessonGallery} from "../lesson/LessonResource";
import {isLessonImageResource} from "../lesson/lesson-text-preview";
import LessonNotes, {type NoteEntry, type NoteEdit} from "../lesson/LessonNotes";
import {noteExcerpt, noteName, noteStyle, sourceLabel} from "../lesson/note-display";
import {selectedSource, locateSource} from "../lesson/note-range";
import LessonQuiz from "../lesson/LessonQuiz";
import LessonWebPage from "../lesson/LessonWebPage";
import { useLessonWorkspace } from "../lesson/useLessonWorkspace";
import { lessonService } from "../lesson/service";
import {lessonBlockRemovalIds, lessonQuestionReferences, refreshLessonBlockResource, rememberInitialMaterialSources, removeLessonBlocks, selectedLessonMaterials, type LessonMaterialBaseline} from '../lesson/workbench-materials';
import { webNoteRecord, type WebAnnotations, type WebNote, type WebNoteAction } from "../lesson/web-notes";
import {
  lessonAgent,
  lessonAgentMessage,
  watchLessonAgent,
} from "../lesson/agent";
import type {
  LessonBlock,
  LessonIdentity,
  LessonMessage,
  LessonNoteTools,
  NoteStyle,
  LessonRecord,
  LessonSource,
} from "../lesson/types";
import GameButton from "./GameButton";
import GameSelect from "./GameSelect";
import Modal from "./Modal";
import LegacyLessonContent from "./LegacyLessonContent";
import ResourceDialog, {reportMessage, resourceFormatLabels} from "./ResourceDialog";
import { ResourcePicker, attachmentsFrom } from "./ResourceAttachments";
import LessonAgentSettings, {type SettingsAnchor} from "./LessonAgentSettings";
import "./lesson-page.css";
import "./lesson-desk.css";
import {useFollowScroll} from "./useFollowScroll";
import {guardLessonBackspace, registerLessonLeaveGuard} from "../lesson/leave-guard";
import "./notebook-behavior.css";
import "./lesson-scrollbars.css";
import "../lesson/lesson-notes.css";

type Props = {
  chapter: RouteChapter;
  theme?: MapTheme;
  lessonNumber?: string;
  node: RouteNode;
  language: Language;
  projectId?: string;
  routeId?: string;
  completed: boolean;
  busy: boolean;
  error: string;
  onComplete: () => void | Promise<void>;
  onMap: () => void;
  onHome: () => void;
};
const uid = () => crypto.randomUUID();
const blank = (): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph" }],
});
function Reply({ text, language }: { text: string; language: Language }) {
  const value = useMemo(() => markdownDocument(text), [text]);
  return <RichEditor value={value} language={language} readOnly />;
}
const agentAssetRoot=import.meta.env.BASE_URL+"assets/images/";
function MessageIdentity({message,language,pendingProvider}:{message:LessonMessage;language:Language;pendingProvider?:string|null}) {
  // Older notebooks did not store who answered. Never relabel an old reply with the currently selected agent.
  const provider=PROVIDERS.find(value=>value.id===(message.provider??(message.status==="pending"?pendingProvider:undefined)));
  return message.role==="user"?<>
    <span className="notebook-user-mark"><UserRound aria-hidden="true"/></span>{translate(language,"我","You")}
  </>:<>
    <span className="notebook-agent-mark">{provider?<img src={agentAssetRoot+provider.icon} alt=""/>:<Bot aria-hidden="true"/>}</span>
    {provider?.name??translate(language,"智能体","Agent")}
  </>;
}
function downloadDraft(value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "lesson-draft.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function NotebookLesson({
  chapter,
  theme = "grassland",
  lessonNumber,
  node,
  language,
  projectId,
  routeId,
  completed,
  busy,
  error,
  onComplete,
  onMap,
  onHome,
}: Props & { projectId: string; routeId: string }) {
  const identity: LessonIdentity = useMemo(
    () => ({ projectId, routeId, nodeId: node.id }),
    [projectId, routeId, node.id],
  );
  const t = (zh: string, en: string) => translate(language, zh, en);
  const store = useLessonWorkspace(identity),
    list = useResourceList(projectId, { routeId, nodeId: node.id });
  const bindings = useResourceBindings(projectId, routeId);
  const [activeEditor, setActiveEditor] = useState<Editor | null>(null),
    [editorBlock, setEditorBlock] = useState("");
  const [selection, setSelection] = useState<{
    blockId: string;
    recordId: string;
  } | null>(null);

  const [resourcesOpen, setResourcesOpen] = useState(false),
    [pickerOpen, setPickerOpen] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [chatTab, setChatTab] = useState<"chat" | "notes">("chat");
  const [chatHidden, setChatHidden] = useState(false);
  const [focusBlockId, setFocusBlockId] = useState<string | null>(null);
  const [noteFocus, setNoteFocus] = useState<{blockId:string;recordId:string} | null>(null);
  const [noteFullScreen,setNoteFullScreen]=useState(false);
  const [paperEditor, setPaperEditor] = useState<Editor|null>(null);
  const [pendingNote, setPendingNote] = useState<{blockId:string; record:LessonRecord}>();
  const [noteTarget, setNoteTarget] = useState<LessonNoteTools['target'] & {blockId:string}>();
  const locateRequest = useRef(0);
  const noteSources = useRef(new Map<string, () => LessonSource | undefined>());
  const writingId = useRef<string | undefined>(undefined);
  type DraftContext = {selection: typeof selection; noteFocus: typeof noteFocus};
  type QuestionDraft = DraftContext & {text:string; quote:{blockId:string;source:LessonSource}|null; attachments:string[]};
  const context:DraftContext = {selection,noteFocus};
  const keyFor = (value:DraftContext) => value.selection ? "question:"+value.selection.recordId : value.noteFocus ? "note:"+value.noteFocus.recordId : "general";
  const draftKey = keyFor(context);
  const [drafts,setDrafts] = useState<Record<string,QuestionDraft>>({});
  const {text:composer="",quote=null,attachments=[]}=drafts[draftKey]??{};
  function changeDraft(change:Partial<Pick<QuestionDraft,"text"|"quote"|"attachments">>, target:DraftContext=context) {
    const key=keyFor(target);
    setDrafts(previous=>{
      const next={...previous};
      const value={...(previous[key]??{text:"",quote:null,attachments:[]}),...target,...change};
      if(value.text || value.quote || value.attachments.length)next[key]=value;else delete next[key];
      return next;
    });
  }
  const setComposer=(text:string)=>changeDraft({text});
  const setQuote=(quote:QuestionDraft["quote"])=>changeDraft({quote});
  const hasDraft=(value:QuestionDraft)=>!!(value.text.trim()||value.quote||value.attachments.length);
  const hasDrafts=Object.values(drafts).some(hasDraft);
  const latestDrafts=useRef(hasDrafts);
  latestDrafts.current=hasDrafts;
  const otherDrafts=Object.entries(drafts).filter(([key,value])=>key!==draftKey&&hasDraft(value));
  const tabId=useId();
  const [messageLimit,setMessageLimit]=useState(30);
  const [replyAnnouncement,setReplyAnnouncement]=useState("");

  const [quizOpen, setQuizOpen] = useState(false);
  const [quizWorking, setQuizWorking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [refreshedResources,setRefreshedResources]=useState<ResourceItem[]>([]);
  const importPending = useRef(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [links, setLinks] = useState('');
  const [linkError, setLinkError] = useState('');
  const [goalsOpen,setGoalsOpen]=useState(false);
  const canvas = useRef<ContinuousLessonEditorHandle>(null);
  const insertion = useRef<LessonCanvasInsertion | null>(null);
  const readingScroll = useRef<HTMLDivElement>(null);
  const readingPosition = useRef(0);
  const [plan, setPlan] = useState<PlanningState | null>(null),
    [options, setOptions] = useState<AgentOptions>({
      model: null,
      effort: null,
    });
  const [providerBusy, setProviderBusy] = useState(false);
  const [settingsAnchor, setSettingsAnchor] = useState<SettingsAnchor | null>(null);
  const closeSettings = useCallback(() => setSettingsAnchor(null), []);
  const settingsId = tabId + "-agent-settings";
  function settingsTrigger(origin: SettingsAnchor["origin"]) {
    const expanded = settingsAnchor?.origin === origin;
    return {
      "aria-expanded": expanded,
      "aria-controls": expanded ? settingsId : undefined,
      "aria-haspopup": "dialog" as const,
      onClick: (event: React.MouseEvent<HTMLButtonElement>) =>
        setSettingsAnchor(expanded ? null : {origin, button: event.currentTarget}),
    };
  }
  useEffect(closeSettings, [chatTab, chatHidden, quizOpen, closeSettings]);
  const [notice, setNotice] = useState(""),
    [chatError, setChatError] = useState("");
  const [working, setWorking] = useState(false),
    [workingStage, setWorkingStage] = useState("");
  const [finishingTarget, setFinishingTarget] = useState<LessonIdentity | null>(null);
  const [proposal, setProposal] = useState<{
    blockId: string;
    recordId: string;
    before: JSONContent;
    after: string;
  } | null>(null);
  const [leave, setLeave] = useState<{reason:"leave"|"finish";failedSave:boolean} | null>(null);
  const exitPending=useRef<{promise:Promise<boolean>;resolve:(answer:boolean)=>void}|null>(null);
  const leaveOperation=useRef<Promise<boolean>|null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [history, setHistory] = useState<LessonBlock[][]>([]);
  const [chatWidth, setChatWidth] = useState<number | undefined>(undefined);
  const [chatHeight, setChatHeight] = useState(44);
  const [viewportWidth,setViewportWidth]=useState(()=>window.innerWidth);
  const [resizing,setResizing]=useState(false);
  const stacked = viewportWidth < 580;
  const defaultChatWidth = viewportWidth <= 820 ? 39 : 34;
  const resizeValue = stacked ? chatHeight : chatWidth ?? defaultChatWidth;
  const resizeMinimum = stacked ? 36 : 24;
  const resizeMaximum = stacked ? 68 : 48;
  useEffect(()=>{const measure=()=>setViewportWidth(window.innerWidth);window.addEventListener('resize',measure);return()=>window.removeEventListener('resize',measure);},[]);
  const input = useRef<HTMLTextAreaElement>(null);
  const scroll = useFollowScroll({enabled:chatTab==="chat"&&!chatHidden&&!quizOpen,resetKey:draftKey});
  const chatScroll=scroll.ref;
  const ime = useRef(createImeGuard()),
    job = useRef<{
      id?: string;
      controller: AbortController;
      blockId: string;
      recordId: string;
      messageId: string;
    } | null>(null);
  const alive = useRef(true),
    initialized = useRef(false),
    knownSources = useRef(new Set<string>());
  const materialBaseline=useRef<LessonMaterialBaseline>({existing:false,scoped:false,inherited:false});
  const finishingRequest = useRef<LessonIdentity | null>(null),
    finishIdentity = useRef(identity);
  finishIdentity.current = identity;
  const current = store.workspace;
  const activeBlock = current?.blocks.find(
    (block) => block.id === selection?.blockId,
  );
  const activeRecord = activeBlock?.records.find(
    (record) => record.id === selection?.recordId,
  );
  const setQuestionInput=useCallback((field:HTMLTextAreaElement|null)=>{
    input.current=field;
    if(!field)return;
    const remove=listenImeBeforeInput(field,ime.current);
    return ()=>{remove();ime.current.reset();if(input.current===field)input.current=null;};
  },[]);
  const focusedBlock = current?.blocks.find(block => block.id === focusBlockId);
  const records = current?.blocks.flatMap(block => block.records.map(record => ({block, record}))) ?? [];
  const notes = records.filter(({record}) => record.kind === "note");
  const focusedEntry = notes.find(({block,record}) => block.id === noteFocus?.blockId && record.id === noteFocus.recordId);
  const focusedNote = focusedEntry?.record;
  const pendingBlock = current?.blocks.find(block => block.id === pendingNote?.blockId);
  const activeNote = pendingBlock && pendingNote ? {block: pendingBlock, record: pendingNote.record} : focusedEntry;
  const paperNote = noteFullScreen ? activeNote : undefined;
  writingId.current = activeNote?.record.id;
  const onLocate = useCallback((request:number, found:boolean) => {
    if (locateRequest.current !== request) return;
    setNoteTarget(undefined);
    if (!found) setNotice(translate(language, "未能定位原文，摘录和笔记已保留。", "Source position unavailable. Your quote and note are retained."));
  }, [language]);
  useEffect(() => {
    if (!noteTarget) return;
    if (writingId.current !== noteTarget.recordId) {setNoteTarget(undefined); return;}
    const timeout = window.setTimeout(() => onLocate(noteTarget.request, false), 15_000);
    return () => window.clearTimeout(timeout);
  }, [noteTarget, activeNote?.record.id, onLocate]);
  const removalIds=removeId && current ? lessonBlockRemovalIds(current.blocks,removeId) : new Set<string>();
  const removalHasRecords=records.some(({block})=>removalIds.has(block.id));
  const removalHasDrafts=Object.values(drafts).some(draft=>
    [draft.selection?.blockId,draft.noteFocus?.blockId,draft.quote?.blockId,...draft.attachments].some(id=>id&&removalIds.has(id)));
  const inherited = attachmentsFrom(
    bindings?.links.filter(
      (link) =>
        (link.kind === "lesson" && link.targetId === node.id) ||
        (link.kind === "chapter" && link.targetId === chapter.id),
    ) ?? [],
    bindings?.items ?? [],
  );
  const resourceMap = new Map(
    [...refreshedResources, ...inherited.map((value) => value.item), ...list.items].map((item) => [
      resourceKey(item),
      item,
    ]),
  );
  const interactionLocked = finishingTarget === identity || busy;
  const blocked = !current || providerBusy || interactionLocked || importing;
  useEffect(() => {
    alive.current = true;
    void planningService.read(projectId).then(
      (value) => {
        if (alive.current) {
          setPlan(value);
          setOptions(value?.agentOptions ?? { model: null, effort: null });
        }
      },
      () => {},
    );
    return () => {
      alive.current = false;
      const pending = job.current;
      pending?.controller.abort();
      if (pending?.id)
        void lessonAgent.cancel(projectId, pending.id).catch(() => {});
    };
  }, [projectId]);
  useEffect(() => {
    if (!current) return;
    if (!initialized.current) {
      initialized.current = true;
      const available = [...resourceMap.values()];
      available.forEach((item) => knownSources.current.add(resourceKey(item)));
      current.blocks.forEach(block=>{if(block.resource)knownSources.current.add(resourceKey(block.resource));});
      const fresh = current.revision === 0 && !current.blocks.length;
      materialBaseline.current.existing = !fresh;
      if (fresh) store.update((value) => ({
          ...value,
          blocks: [
            ...available.map(resourceBlock),
            {
              id: uid(),
              kind: "text",
              collapsed: false,
              content: blank(),
              records: [],
            },
          ],
        }));
    }
    rememberInitialMaterialSources(materialBaseline.current,knownSources.current,
      list.loaded&&!list.error?list.items:undefined,bindings?inherited.map(value=>value.item):undefined);
  }, [current, list.items, list.loaded, list.error, bindings]);
  useEffect(() => {
    if (!initialized.current || !current || importPending.current) return;
    const additions = [...resourceMap.values()].filter(
      (item) => !knownSources.current.has(resourceKey(item)),
    );
    if (!additions.length) return;
    additions.forEach((item) => knownSources.current.add(resourceKey(item)));
    setHistory([]);
    store.update((value) => {
      const blocks = [...value.blocks],
        fresh = additions
          .filter(
            (item) =>
              !blocks.some(
                (block) =>
                  block.resource &&
                  resourceKey(block.resource) === resourceKey(item),
              ),
          )
          .map(resourceBlock);
      const insert = insertion.current;
      if (fresh.length) insertion.current = null;
      return fresh.length ? { ...value, blocks: insert ? insert(blocks, fresh) : [...blocks, ...fresh] } : value;
    });
  }, [list.items, bindings, current, importing]);
  useLayoutEffect(() => {scroll.onNewContent();}, [activeRecord?.messages,workingStage,scroll.onNewContent]);
  useEffect(()=>{setMessageLimit(30);},[draftKey]);
  useEffect(()=>{
    if(!hasDrafts)return;
    const protect=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
    window.addEventListener("beforeunload",protect);
    return ()=>window.removeEventListener("beforeunload",protect);
  },[hasDrafts]);
  useEffect(()=>()=>{exitPending.current?.resolve(false);exitPending.current=null;},[]);
  const leaveGuard=useRef(requestLeave);
  leaveGuard.current=requestLeave;
  useEffect(()=>registerLessonLeaveGuard(()=>leaveGuard.current()),[identity]);
  useEffect(()=>guardLessonBackspace(window),[]);

  function resourceBlock(item: ResourceItem): LessonBlock {
    return {
      id: uid(),
      kind: "resource",
      resource: { id: item.id, version: item.version },
      title: item.name,
      collapsed: false,
      records: [],
    };
  }
  // A question without an explicit reference belongs to the editable document,
  // not to an arbitrary first file (which could be unrelated to the question).
  function conversationBlock(): string {
    const workspace = store.current.current;
    if (!workspace) return '';
    const text = workspace.blocks.find(block=>block.kind==='text' && block.id===editorBlock)
      ?? workspace.blocks.find(block=>block.kind==='text');
    if (text) return text.id;
    const block:LessonBlock={id:uid(),kind:'text',collapsed:false,content:blank(),records:[]};
    store.update(value=>({...value,blocks:[...value.blocks,block]}));
    return block.id;
  }
  // A structural snapshot is only safe until the next edit. RichEditor retains its
  // own text undo history; never restore an old block snapshot over newer notes.
  function changeBlock(
    id: string,
    change: (block: LessonBlock) => LessonBlock,
  ) {
    setHistory([]);
    return store.update((value) => ({
      ...value,
      blocks: value.blocks.map((block) =>
        block.id === id ? change(block) : block,
      ),
    }));
  }
  function changeRecord(
    blockId: string,
    recordId: string,
    change: (record: LessonRecord) => LessonRecord,
  ) {
    changeBlock(blockId, (block) => ({
      ...block,
      records: block.records.map((record) =>
        record.id === recordId ? change(record) : record,
      ),
    }));
  }
  function remember() {
    if (store.current.current) {
      const snapshot = structuredClone(store.current.current.blocks);
      setHistory((previous) => [
        ...previous.slice(-19),
        snapshot,
      ]);
    }
  }
  function removeBlankTextBlock(id: string) {
    const value = store.current.current;
    if (!value || blocked || job.current?.blockId === id) return false;
    // Unsent drafts also own their quoted source; do not orphan a draft when
    // its original text has since been cleared.
    const protectedIds = new Set(Object.values(drafts).flatMap(draft => [draft.quote?.blockId, draft.selection?.blockId, draft.noteFocus?.blockId, ...draft.attachments].filter((item): item is string => !!item)));
    const next = removeEmptyCanvasText(value.blocks, id, protectedIds);
    if (next === value.blocks) return false;
    remember();
    store.update(current => ({...current, blocks: next}));
    return true;
  }
  function move(id: string, index: number) {
    remember();
    store.update((value) => {
      const blocks = [...value.blocks],
        from = blocks.findIndex((block) => block.id === id);
      if (from < 0) return value;
      const block = blocks[from];
      const group = block.galleryId ? blocks.filter(item=>item.galleryId===block.galleryId) : [block];
      const ids = new Set(group.map(item=>item.id));
      const remaining = blocks.filter(item=>!ids.has(item.id));
      let insertion = Math.max(0, Math.min(index, blocks.length-1));
      const destination = blocks[insertion];
      if (ids.has(destination.id)) {
        const direction = insertion > from ? 1 : -1;
        while(insertion>=0 && insertion<blocks.length && ids.has(blocks[insertion].id)) insertion+=direction;
      }
      const target = blocks[insertion];
      const targetGroup = target?.galleryId ? remaining.filter(item=>item.galleryId===target.galleryId) : target ? [target] : [];
      const anchor = index>from ? targetGroup.at(-1) : targetGroup[0];
      let at = anchor ? remaining.findIndex(item=>item.id===anchor.id) : insertion<0?0:remaining.length;
      if (anchor && index>from) at++;
      remaining.splice(Math.max(0,at),0,...group);
      return {...value,blocks:remaining};
    });
  }
  function undo() {
    const snapshot = history.at(-1);
    if (!snapshot || working) return;
    store.update((value) => ({ ...value, blocks: snapshot }));
    setHistory((previous) => previous.slice(0, -1));
  }
  function newRecord(
    blockId: string,
    kind: LessonRecord["kind"],
    source?: LessonSource,
    content?: JSONContent,
    noteId?: string,
    noteStyle: NoteStyle = content || !source ? "long" : "quick",
  ) {
    const record: LessonRecord = {
      id: uid(),
      kind,
      title:
        kind === "note"
          ? ""
          : t("新的提问", "New question"),
      collapsed: true,
      messages: [],
      ...(kind === "note" ? { noteStyle, content: content ?? blank() } : {}),
      ...(source ? { source } : {}),
      ...(kind === "question" && noteId ? {noteId} : {}),
    };
    // A new writer is ephemeral until the first edit. Opening it is not a save.
    const draft = kind === "note" && !content;
    setPendingNote(draft ? {blockId, record} : undefined);
    if (!draft) changeBlock(blockId, block => ({...block, records: [...block.records, record]}));
    if (kind === "question") {
      setChatTab("chat"); setChatHidden(false);
      setSelection({ blockId, recordId: record.id });
      if(!noteId){setNoteFocus(null);setNoteFullScreen(false);}
      setChatError("");
      requestAnimationFrame(()=>input.current?.focus());
    } else {
      setNoteFocus(draft ? null : {blockId, recordId: record.id});
      setNoteFullScreen(false);
      setSelection(null);
      setChatHidden(false);
      setChatTab("notes");
    }
    return record.id;
  }
  async function commitWebNote(blockId: string, action: WebNoteAction, note: WebNote) {
    const workspace = store.current.current;
    if (!workspace || !alive.current || finishIdentity.current !== identity || finishingRequest.current || interactionLocked)
      return false;
    const block = workspace.blocks.find(value => value.id === blockId);
    if (!block || (block.collapsed && focusBlockId !== block.id) || (block.kind !== "link" && block.kind !== "resource")) return false;
    const index = block.records.findIndex(record => record.id === note.id);
    const previous = block.records[index];
    if (previous && (previous.kind !== "note" || previous.source?.web?.url !== note.anchor.url)) return false;
    if (action === "delete" && !previous) return true;
    const next = action === "save" ? webNoteRecord(note, t("网页笔记", "Page note"), previous) : undefined;
    const version = changeBlock(blockId, value => {
      const records = [...value.records];
      records.splice(previous ? index : records.length, previous ? 1 : 0, ...(next ? [next] : []));
      return {...value, records};
    });
    if (version !== undefined && await store.flushUpdate(version)) return true;

    // Keep the unsaved text in the native editor while preserving unrelated notebook edits.
    if (alive.current && finishIdentity.current === identity) changeBlock(blockId, value => {
      const current = value.records.findIndex(record => record.id === note.id);
      if (next ? value.records[current] !== next : current >= 0) return value;
      const records = [...value.records];
      if (current >= 0) records.splice(current, 1);
      if (previous) records.splice(index, 0, previous);
      return {...value, records};
    });
    return false;
  }
  function annotationsFor(block: LessonBlock): WebAnnotations {
    return {records: block.records, commit: (action, note) => commitWebNote(block.id, action, note)};
  }
  function cite(blockId: string, source: LessonSource, aboutNote = false) {
    setChatHidden(false);
    setChatTab("chat");
    const targetSelection=selection?.blockId===blockId && (aboutNote || !activeRecord?.noteId) ? selection : null;
    if (!aboutNote) {setNoteFocus(null); setNoteFullScreen(false); setPendingNote(undefined);}
    if(selection!==targetSelection)setSelection(targetSelection);
    changeDraft({quote:{blockId,source:{...source,quote:source.quote.slice(0,10_000)}}},{selection:targetSelection,noteFocus:aboutNote ? noteFocus : null});
    requestAnimationFrame(()=>input.current?.focus());
  }
  async function switchProvider(provider: ProviderId) {
    if (!plan || working || providerBusy) return;
    setProviderBusy(true);
    setChatError("");
    try {
      setPlan(await planningService.provider(plan, provider));
      setOptions({ model: null, effort: null });
    } catch (cause) {
      // A provider change can be requested on either the Chat or Notes tab.
      setNotice(lessonAgentMessage(cause, language));
    } finally {
      setProviderBusy(false);
    }
  }
  function response(
    blockId: string,
    recordId: string,
    messageId: string,
    text: string,
    status: LessonMessage["status"],
    provider?: ProviderId,
  ) {
    changeRecord(blockId, recordId, (record) => ({
      ...record,
      messages: record.messages.map((message) =>
        message.id === messageId ? { ...message, text, status, ...(provider?{provider}:{}) } : message,
      ),
    }));
  }
  async function send(
    intent: "ask" | "rewrite" = "ask",
    target?: { blockId: string; record: LessonRecord },
  ) {
    if (job.current || working || blocked || (!composer.trim() && !attachments.length && !target))
      return;
    const text = composer.trim() || (target
      ? t(
          "请整理这条笔记，保留原意并纠正明显错误，给我可预览的修改建议。",
          "Polish this note, preserving its meaning and correcting clear mistakes. Propose a replacement for preview.",
        )
      : t('请查看附件。','Please review the attached materials.'));
    const blockId =
      target?.blockId ??
      quote?.blockId ??
      activeBlock?.id ??
      attachments[0] ??
      conversationBlock();
    if (!blockId) {
      setChatError(t("请先插入一个内容块。", "Insert a content block first."));
      return;
    }
    const reused = target
      ? (activeBlock?.id===blockId && activeRecord?.kind==="question" && activeRecord.noteId===target.record.id
          ? activeRecord.id
          : undefined)
      : activeRecord?.kind === "question" && activeBlock?.id === blockId
        ? activeRecord.id
        : undefined;
    let referenceResult:ReturnType<typeof lessonQuestionReferences>;
    try {referenceResult=lessonQuestionReferences(store.current.current!.blocks,blockId,reused?activeRecord:undefined,quote,attachments);}
    catch(cause){
      setChatError(String(cause).includes('LESSON_REFERENCE_LIMIT')
        ? t('该对话的资料引用已达到上限，请减少附件或新建提问。','This conversation has reached its reference limit. Remove attachments or start a new question.')
        : t('引用的资料已不可用，请移除后重新添加。','A referenced material is unavailable. Remove it and attach it again.'));
      return;
    }
    const {primarySource,references:sources}=referenceResult;
    const recordId = reused ?? newRecord(blockId, 'question', undefined, undefined, target?.record.id);
    const messageId = uid(),
      controller = new AbortController();
    job.current = { controller, blockId, recordId, messageId };
    setWorking(true);
    setChatError("");
    setWorkingStage(t("正在连接智能体…", "Connecting to agent…"));
    setReplyAnnouncement("");
    changeDraft({text:"",quote:null,attachments:[]});
    scroll.followLatest();
    changeRecord(blockId, recordId, (record) => ({
      ...record,
      title: record.messages.length ? record.title : text.slice(0, 70),
      ...(primarySource ? { source: primarySource } : {}),
      ...(sources.length ? {references:sources} : {}),
      messages: [
        ...record.messages,
        { id: uid(), role: "user", text, status: "complete" },
        { id: messageId, role: "assistant", text: "", status: "pending" },
      ],
    }));
    setSelection({ blockId, recordId });
    setChatTab("chat"); setChatHidden(false);
    try {
      if (!(await store.flush())) throw new Error("LESSON_SAVE_FAILED");
      const started = await lessonAgent.start({
        ...identity,
        expectedRevision: store.current.current!.revision,
        blockId,
        recordId,
        locale: language,
        agentOptions: options,
        intent,
        ...(target ? { targetRecordId: target.record.id } : {}),
      });
      if (controller.signal.aborted || !alive.current) {
        void lessonAgent.cancel(projectId, started.id).catch(() => {});
        return;
      }
      job.current!.id = started.id;
      const result = await watchLessonAgent(
        projectId,
        started.id,
        (value) => {
          if (!alive.current || job.current?.messageId !== messageId) return;
          response(
            blockId,
            recordId,
            messageId,
            value.text,
            value.state === "completed"
              ? "complete"
              : value.state === "pending"
                ? "pending"
                : "incomplete",
            value.provider,
          );
          setWorkingStage(value.stage === 'thinking' ? t('正在思考…', 'Thinking…') : value.stage === 'connecting' ? t('正在连接智能体…', 'Connecting to agent…') : t('正在回答…', 'Responding…'));
        },
        controller.signal,
      );
      if (!alive.current || job.current?.messageId !== messageId) return;
      if (result?.state === "completed" && result.editText && target)
        setProposal({
          blockId,
          recordId: target.record.id,
          before: structuredClone(target.record.content ?? blank()),
          after: result.editText,
        });
      if (result?.state === "completed")setReplyAnnouncement(t("收到智能体回复。","Agent reply received."));
      if (result?.state === "failed")
        setChatError(lessonAgentMessage(result.errorCode, language));
    } catch (cause) {
      if (alive.current) {
        setChatError(lessonAgentMessage(cause, language));
        changeRecord(blockId, recordId, (record) => ({
          ...record,
          messages: record.messages.map((message) =>
            message.id === messageId
              ? { ...message, status: "incomplete" }
              : message,
          ),
        }));
      }
    } finally {
      if (alive.current && job.current?.messageId === messageId) {
        job.current = null;
        setWorking(false);
        setWorkingStage("");
        void store.flush();
      }
    }
  }
  async function stop() {
    const pending = job.current;
    if (!pending) return;
    job.current = null;
    pending.controller.abort();
    try {
      if (pending.id) {
        const result = await lessonAgent.cancel(projectId, pending.id);
        if (alive.current)
          response(
            pending.blockId,
            pending.recordId,
            pending.messageId,
            result.text,
            "incomplete",
            result.provider,
          );
      }
    } catch {
      setChatError(
        t(
          "已停止接收，已有回复保留。",
          "Stopped receiving. The partial reply was kept.",
        ),
      );
    }
    if (alive.current) {
      changeRecord(pending.blockId, pending.recordId, (record) => ({
        ...record,
        messages: record.messages.map((message) =>
          message.id === pending.messageId
            ? { ...message, status: "incomplete" }
            : message,
        ),
      }));
      setWorking(false);
      setWorkingStage("");
      job.current = null;
      void store.flush();
    }
  }
  function confirmExit(reason:"leave"|"finish",failedSave=false) {
    if(exitPending.current)return exitPending.current.promise;
    let resolve!:(answer:boolean)=>void;
    const promise=new Promise<boolean>(done=>{resolve=done;});
    exitPending.current={promise,resolve};
    setLeave({reason,failedSave});
    return promise;
  }
  function settleExit(answer:boolean) {
    exitPending.current?.resolve(answer);
    exitPending.current=null;
    setLeave(null);
  }
  async function requestLeave():Promise<boolean> {
    if (finishingRequest.current === identity || busy) return false;
    if (leaveOperation.current)return leaveOperation.current;
    if (importPending.current) return false;
    if (working||job.current||quizWorking) {
      setNotice(t("请先停止当前回答，再离开小节。","Stop the current reply before leaving."));
      return false;
    }
    const operation=(async()=>{
      const saved=!store.current.current||await store.flush();
      if(!alive.current||finishIdentity.current!==identity||finishingRequest.current||job.current)return false;
      if(saved&&!latestDrafts.current)return true;
      return confirmExit("leave",!saved);
    })();
    leaveOperation.current=operation;
    try{return await operation;}finally{if(leaveOperation.current===operation)leaveOperation.current=null;}
  }
  async function navigate(action: () => void) {
    if(await requestLeave())action();
  }
  async function finishLesson() {
    if (finishingRequest.current === identity || leaveOperation.current || !alive.current || busy || working || !current || completed)
      return;
    const target = identity;
    finishingRequest.current = target;
    setFinishingTarget(target);
    try {
      if(hasDrafts && !await confirmExit("finish"))return;
      const saved = await store.flush();
      if (!saved || !alive.current || finishIdentity.current !== target) return;
      await onComplete();
    } catch {
      if (alive.current && finishIdentity.current === target)
        setNotice(t("保存失败，请重试。", "Could not save progress. Try again."));
    } finally {
      if (finishingRequest.current === target) {
        finishingRequest.current = null;
        if (alive.current && finishIdentity.current === target)
          setFinishingTarget(null);
      }
    }
  }
  function removeBlock() {
    const workspace=store.current.current;
    if (!removeId||!workspace||blocked||working||job.current||quizWorking)return;
    const ids=lessonBlockRemovalIds(workspace.blocks,removeId);
    if(!ids.size){setRemoveId(null);return;}
    // A removed card is still available for explicit insertion from the library.
    // A delayed list refresh must not automatically restore its placement.
    workspace.blocks.forEach(block=>{if(ids.has(block.id)&&block.resource)knownSources.current.add(resourceKey(block.resource));});
    remember();
    store.update(value=>({...value,blocks:removeLessonBlocks(value.blocks,ids)}));
    if(selection&&ids.has(selection.blockId))setSelection(null);
    if(pendingNote&&ids.has(pendingNote.blockId))setPendingNote(undefined);
    if(noteFocus&&ids.has(noteFocus.blockId)){setNoteFocus(null);setNoteFullScreen(false);}
    if(focusBlockId&&ids.has(focusBlockId))setFocusBlockId(null);
    if(ids.has(editorBlock)){setEditorBlock("");setActiveEditor(null);}
    if(proposal&&ids.has(proposal.blockId))setProposal(null);
    setDrafts(previous=>{
      const next:typeof previous={};
      for(const [key,draft] of Object.entries(previous)){
        const owner=draft.selection?.blockId??draft.noteFocus?.blockId;
        if(owner&&ids.has(owner))continue;
        const remaining={...draft,
          noteFocus:draft.noteFocus&&ids.has(draft.noteFocus.blockId)?null:draft.noteFocus,
          quote:draft.quote&&ids.has(draft.quote.blockId)?null:draft.quote,
          attachments:draft.attachments.filter(id=>!ids.has(id))};
        if(hasDraft(remaining))next[key]=remaining;
      }
      return next;
    });
    setChatError("");
    setRemoveId(null);
    void store.flush();
  }
  const saveText =
    store.status === "loading" ? t('正在打开…','Opening…') : store.status === "saving"
      ? t("保存中…", "Saving…")
      : store.status === "saved"
        ? t("已保存", "Saved")
        : store.status === "error"
          ? t("保存失败 · 草稿已保留", "Save failed · draft retained")
          : t("未保存", "Unsaved");
  const focusEditor = (blockId: string, editor: Editor | null) => {
    if (editor) {setActiveEditor(editor);setEditorBlock(blockId);}
    else if (editorBlock===blockId) setActiveEditor(null);
  };
  function materialType(block:LessonBlock, item?:ResourceItem, galleryCount=0) {
    if (galleryCount>1) return {Icon:Images,label:t(`${galleryCount} 张图片`,`${galleryCount} images`)};
    if (block.kind==='link'||item?.format==='web') return {Icon:Link2,label:t('网页链接','Web page')};
    if (item&&isLessonImageResource(item)) return {Icon:ImageIcon,label:t('图片','Image')};
    const icons={pdf:FileText,document:FileText,captions:FileText,audio:Headphones,video:Film,web:Link2,file:File};
    return item ? {Icon:icons[item.format],label:t(...resourceFormatLabels[item.format])} : {Icon:block.kind==='math'?FileText:Paperclip,label:t('资料','Material')};
  }
  function placeMaterials(items:ResourceItem[], insert:LessonCanvasInsertion|null, gallery=false, reopen=true) {
    const ids:string[]=[];
    if (!items.length) return ids;
    const group=gallery?uid():undefined;
    items.forEach(item=>knownSources.current.add(resourceKey(item)));
    remember();
    store.update(value=>{
      const fresh:LessonBlock[]=[],blocks=[...value.blocks];
      for (const item of items) {
        const existing=blocks.find(block=>block.resource&&resourceKey(block.resource)===resourceKey(item));
        if (existing) {
          ids.push(existing.id);
          if(reopen&&existing.collapsed)blocks[blocks.indexOf(existing)]={...existing,collapsed:false};
          continue;
        }
        const block=resourceBlock(item);
        if(group&&isLessonImageResource(item))block.galleryId=group;
        ids.push(block.id);fresh.push(block);
      }
      return {...value,blocks:insert?insert(blocks,fresh):[...blocks,...fresh]};
    });
    return ids;
  }
  async function updateResourceSource(blockId:string, item:ResourceItem) {
    if(importPending.current||blocked||working||job.current||quizWorking)throw Error('LESSON_RESOURCE_UNAVAILABLE');
    const originalKey=resourceKey(item);
    const samePlacement=()=>store.current.current?.blocks.some(block=>block.id===blockId&&block.resource&&resourceKey(block.resource)===originalKey);
    if(!samePlacement())throw Error('LESSON_RESOURCE_UNAVAILABLE');
    importPending.current=true;setImporting(true);
    try {
      // Persist the original placement first; the native host authorizes the
      // saved lesson and finds the current original without taking a UI path.
      if(!await store.flush())throw Error('LESSON_SAVE_FAILED');
      if(!alive.current||finishIdentity.current!==identity||!samePlacement())throw Error('LESSON_RESOURCE_UNAVAILABLE');
      const updated=await lessonService.refreshResource(identity,item);
      if(!alive.current||finishIdentity.current!==identity||!samePlacement())throw Error('LESSON_RESOURCE_UNAVAILABLE');
      const updatedKey=resourceKey(updated);
      knownSources.current.add(updatedKey);
      // Keep the previous item available for undo and other existing blocks;
      // refreshing the scoped resource list must not append a duplicate card.
      setRefreshedResources(previous=>[...previous.filter(value=>![originalKey,updatedKey].includes(resourceKey(value))),item,updated]);
      if(updatedKey!==originalKey){
        remember();
        const version=store.update(value=>({...value,blocks:refreshLessonBlockResource(value.blocks,blockId,item,updated)}));
        if(version===undefined||!await store.flushUpdate(version)){
          setNotice(t("原件已更新，但文档尚未保存，请重试保存。","Source updated, but the document has not been saved. Retry saving."));
        }
      }
      await list.refresh().catch(()=>{});
    } finally {importPending.current=false;setImporting(false);}
  }
  async function refreshSelection(report:ResourceImport, before:Set<string>) {
    const available=await list.refresh();
    return selectedLessonMaterials(report,available,before);
  }
  function resourceFeedback(report:ResourceImport) {
    if(report.overLimit||report.skipped||report.invalidLines?.length||report.scanLimited||report.duplicates||report.unsupportedFiles?.length)
      setNotice(reportMessage(report,language,true));
  }
  async function chooseMaterials(kind?:LessonFileKind, question=false) {
    if (importPending.current||blocked||!list.enabled) return;
    const target=context;
    const insert=question?null:canvas.current?.captureInsertion()??null;
    const before=new Set(list.items.map(resourceKey));
    importPending.current=true;setImporting(true);setChatError('');
    try {
      const report=await resourceService.addFiles(projectId,{routeId,nodeId:node.id},kind);
      if(!report)return;
      const items=await refreshSelection(report,before);
      if (!alive.current||finishIdentity.current!==identity)return;
      const ids=placeMaterials(items,insert,kind==='image',!question);
      if (question && ids.length) setDrafts(previous=>{
        const key=keyFor(target),value=previous[key]??{...target,text:'',quote:null,attachments:[]};
        return {...previous,[key]:{...value,attachments:[...new Set([...value.attachments,...ids])]}};
      });
      resourceFeedback(report);
    } catch(cause) {
      if(question)setChatError(resourceMessage(cause,language));
      else setNotice(resourceMessage(cause,language));
    } finally {
      importPending.current=false;setImporting(false);
      if(question)requestAnimationFrame(()=>input.current?.focus());
    }
  }
  async function addWebLinks() {
    if(!links.trim()||importPending.current)return;
    const before=new Set(list.items.map(resourceKey));
    importPending.current=true;setImporting(true);setLinkError('');
    try{
      const report=await resourceService.addLinks(projectId,links,{routeId,nodeId:node.id});
      const items=await refreshSelection(report,before);
      if(!alive.current||finishIdentity.current!==identity)return;
      placeMaterials(items,insertion.current);
      insertion.current=null;
      if(report.invalidLines.length||report.overLimit){setLinkError(reportMessage(report,language,true));return;}
      setLinkOpen(false);setLinks('');resourceFeedback(report);
    }catch(cause){setLinkError(resourceMessage(cause,language));}
    finally{importPending.current=false;setImporting(false);}
  }
  function beginInsert(kind: string) {
    if(blocked)return;
    if(kind==='formula'){canvas.current?.openFormula();return;}
    if(kind==='code'){canvas.current?.insertCodeBlock();return;}
    if(!list.enabled)return;
    if(kind==='web'){
      insertion.current=canvas.current?.captureInsertion()??null;
      setLinks('');setLinkError('');setLinkOpen(true);
    }else if(kind==='image')void chooseMaterials('singleImage');
    else if(kind==='gallery')void chooseMaterials('image');
    else if(kind==='file')void chooseMaterials();
  }
  function manageMaterials() {
    if(blocked||!list.enabled)return;
    insertion.current=canvas.current?.captureInsertion()??null;
    setResourcesOpen(true);
  }
  async function exportMarkdown() {
    if (!current) return;
    const {lessonService}=await import("../lesson/service");
    const blocks=await Promise.all(current.blocks.map(async block=>{
      if(block.kind!=="resource"||!block.resource)return block;
      const resource=resourceMap.get(resourceKey(block.resource));
      if(resource?.format!=="web")return resource?{...block,url:"./"+encodeURIComponent(resource.name)}:block;
      try{const preview=await lessonService.preview(identity,block.resource);return {...block,url:preview.url};}
      catch{return block;}
    }));
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([lessonBlocksMarkdown(blocks, language)], {type:"text/markdown;charset=utf-8"}));
    link.href = url; link.download = (node.title || "lesson").replace(/[\/:*?"<>|]/g, "_") + ".md"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function copyReply(text:string) {
    try {
      if(!navigator.clipboard?.writeText)throw Error('CLIPBOARD_UNAVAILABLE');
      await navigator.clipboard.writeText(text);
      setNotice(t('已复制','Copied'));
    }catch{setNotice(t('无法复制，请选中内容后复制。','Could not copy. Select the text and copy it.'));}
  }
  function toggleReader(blockId: string) {
    if (focusBlockId === blockId) {
      setFocusBlockId(null);
      requestAnimationFrame(() => {if (readingScroll.current) readingScroll.current.scrollTop = readingPosition.current;});
    } else {
      readingPosition.current = readingScroll.current?.scrollTop ?? 0;
      setFocusBlockId(blockId); setActiveEditor(null);
      requestAnimationFrame(() => {if (readingScroll.current) readingScroll.current.scrollTop = 0;});
    }
  }
  function openNote(blockId:string, recordId:string) {
    setPendingNote(undefined); setNoteFocus({blockId,recordId}); setNoteFullScreen(false);
    const thread=current?.blocks.find(block=>block.id===blockId)?.records.filter(record=>record.noteId===recordId).at(-1);
    setSelection(thread?{blockId,recordId:thread.id}:null); setChatTab("notes"); setChatHidden(false);
  }
  function addNote(blockId:string, style:NoteStyle = "quick") {
    const reference = quote?.blockId === blockId ? quote.source : undefined;
    const prose = blockId === editorBlock && activeEditor && !activeEditor.isDestroyed ? activeEditor.view.dom : undefined;
    const captured = noteSources.current.get(blockId)?.();
    const source = reference ?? captured ?? (prose ? selectedSource(prose) : undefined);
    if (current?.blocks.some(block => block.id === blockId && block.collapsed)) {
      changeBlock(blockId, block => ({...block, collapsed:false}));
    }
    newRecord(blockId, "note", source, undefined, undefined, style);
    if (reference) setQuote(null);
  }
  function noteAboutText() {
    const owner = current?.blocks.find(block => block.id === editorBlock) ?? current?.blocks[0];
    if (!owner) return;
    const editor = activeEditor && !activeEditor.isDestroyed ? activeEditor : null;
    const text = editor ? selectedEditorText(editor) : "";
    const source = editor ? selectedSource(editor.view.dom) ?? (text ? {quote:text} : undefined) : undefined;
    newRecord(owner.id,"note",source);
  }
  function createFromIndex(style:NoteStyle) {
    const scroll = readingScroll.current;
    let visibleBlock: string | undefined;
    if (style === 'quick' && scroll && !focusBlockId && !quote) {
      const viewport = scroll.getBoundingClientRect();
      let mostVisible = 0;
      for (const unit of scroll.querySelectorAll<HTMLElement>('[data-lesson-block-id]')) {
        const rect = unit.getBoundingClientRect();
        const height = Math.min(rect.bottom, viewport.bottom) - Math.max(rect.top, viewport.top);
        if (height > mostVisible) {mostVisible = height; visibleBlock = unit.dataset.lessonBlockId;}
      }
    }
    const owner = focusBlockId ?? quote?.blockId ?? visibleBlock ?? activeBlock?.id ?? conversationBlock();
    if (owner) addNote(owner, style);
  }
  function writeNote(change:NoteEdit) {
    if (!activeNote) return;
    const {block,record} = activeNote;
    if (pendingNote && change.noteStyle) {
      setPendingNote({blockId:block.id, record:{...record,...change}});
      return;
    }
    if (pendingNote) {
      // Two input events may run before React commits the first render.
      changeBlock(block.id, item => ({...item, records:item.records.some(value => value.id === record.id)
        ? item.records.map(value => value.id === record.id ? {...value,...change} : value)
        : [...item.records, {...record,...change}]}));
      setPendingNote(undefined);
      setNoteFocus({blockId:block.id,recordId:record.id});
    } else changeRecord(block.id,record.id,item => ({...item,noteStyle:noteStyle(item),...change}));
  }
  function closeNote() {
    setPendingNote(undefined); setNoteFocus(null); setNoteFullScreen(false);
    if (activeRecord?.noteId) setSelection(null);
  }
  async function finishNote() {
    const id = activeNote?.record.id;
    const saved = await store.flush();
    if (alive.current && writingId.current === id) {
      if (saved) closeNote();
      else setNotice(t("保存失败，笔记草稿已保留，请重试。","Save failed. Your edits are retained. Please retry."));
    }
  }
  const canDeleteNote = !!focusedNote && !working &&
    !Object.values(drafts).some(draft => draft.noteFocus?.recordId === focusedNote.id && hasDraft(draft));
  function deleteNote() {
    if (!focusedEntry || !canDeleteNote) return;
    const {block, record} = focusedEntry;
    changeBlock(block.id, item => ({...item, records:item.records
      .filter(value => value.id !== record.id)
      .map(value => {
        if (value.noteId !== record.id) return value;
        const {noteId, ...question} = value;
        return question;
      })}));
    closeNote();
    void store.flush();
  }
  function locateNote({block,record}: NoteEntry) {
    const {source} = record;
    const owner = block.galleryId ? current?.blocks.find(item => item.galleryId === block.galleryId) ?? block : block;
    const request = ++locateRequest.current;
    setNoteTarget(undefined);
    if (owner.collapsed) changeBlock(owner.id, item => ({...item,collapsed:false}));
    if (focusBlockId && focusBlockId !== owner.id) setFocusBlockId(null);
    requestAnimationFrame(() => {
      if (request !== locateRequest.current || !alive.current || writingId.current !== record.id) return;
      const region = readingScroll.current?.querySelector<HTMLElement>('[data-lesson-block-id="' + CSS.escape(owner.id) + '"]');
      if (!region) {onLocate(request, false); return;}
      if (!focusBlockId || focusBlockId !== owner.id) region.scrollIntoView({block:'start', inline:'nearest'});
      if (!source || block.galleryId || (!source.quote && !source.page && source.startMs === undefined)) return;
      if (block.kind === 'text' && source.quote) {
        const prose = region.querySelector<HTMLElement>('.continuous-prose .lesson-rich-content');
        onLocate(request, !!prose && locateSource(prose, source));
      } else if (block.kind === 'resource' || block.kind === 'link') {
        setNoteTarget({blockId:block.id, recordId:record.id, source, request});
      }
    });
  }
  function noteToolsFor(block:LessonBlock): LessonNoteTools {
    const saved = block.records.filter(item => item.kind === 'note');
    return {
      records: pendingNote?.blockId === block.id ? [...saved,pendingNote.record] : saved,
      bindSource: capture => {
        if (capture) noteSources.current.set(block.id,capture);
        else noteSources.current.delete(block.id);
      },
      onCreate: source => newRecord(block.id, "note", source),
      onOpen: id => {if (id !== pendingNote?.record.id) openNote(block.id,id); else {setChatTab("notes");setChatHidden(false);}},
      target: noteTarget?.blockId === block.id ? noteTarget : undefined,
      onLocate,
    };
  }
  function submitQuestion() {
    if (noteFocus && focusedNote) void send("rewrite", {blockId: noteFocus.blockId, record: focusedNote});
    else void send();
  }
  async function toggleQuiz() {
    if(quizWorking)return;
    if(quizOpen && !(await store.flush())) {
      setNotice(t('自测记录尚未保存，请重试保存。','The quiz has not been saved. Retry saving.'));
      return;
    }
    setQuizOpen(!quizOpen);
  }
  function resizeTo(value:number) {
    const bounded=Math.max(resizeMinimum,Math.min(resizeMaximum,value));
    if(stacked)setChatHeight(bounded);else setChatWidth(bounded);
  }
  function askAbout(block:LessonBlock, group:LessonBlock[]=[]) {
    const owner=quote?.blockId&&(quote.blockId===block.id||group.some(value=>value.id===quote.blockId))?quote.blockId:block.id;
    newRecord(owner,'question',quote?.blockId===owner?quote.source:undefined);
    if(quote?.blockId===owner)setQuote(null);
  }
  function renderRecords(block:LessonBlock) {
    return <div className="notebook-records">
      {block.records.map(record => <section className={`notebook-record notebook-record--${record.kind}`} key={record.id}>
        <button className="notebook-record-toggle" aria-expanded={!record.collapsed}
          onClick={() => changeRecord(block.id, record.id, item => ({...item, collapsed:!item.collapsed}))}>
          {record.collapsed ? <ChevronRight/> : <ChevronDown/>}
          {record.kind === "note" ? <StickyNote/> : <MessageCircle/>}
          <span className="notebook-record-label"><strong>{record.title || (record.kind==="note" ? t("笔记","Note") : "")}</strong>{record.collapsed && record.kind==='note' && noteExcerpt(record.content,140) && <small>{noteExcerpt(record.content,140)}</small>}</span>
          <small className="notebook-record-location">{[sourceLabel(record.source, language),record.kind === "question" ? `${Math.ceil(record.messages.length / 2)}${t(" 轮"," turns")}` : ''].filter(Boolean).join(' · ')}</small>
        </button>
        {!record.collapsed && <div className="notebook-record-body">
          {record.source?.quote && <blockquote>{record.source.quote}</blockquote>}
          {record.references?.map((reference,index) => <span key={index} className="notebook-reference">{current?.blocks.find(item=>item.id===reference.blockId)?.title || t("引用内容","Referenced content")} {sourceLabel(reference.source,language)}</span>)}
          {record.kind === "note" ? <>
            <div className="notebook-note-preview"><RichEditor readOnly value={record.content ?? blank()} language={language}/></div>
            <button className="notebook-inline-action" onClick={()=>openNote(block.id,record.id)}><Maximize2/>{t("编辑完整笔记","Edit full note")}</button>
          </> : <>
            <div className="notebook-thread-preview">{record.messages.length>8&&<p className="notebook-muted">{t("较早消息可在对话中查看","Earlier messages are available in the conversation")} · {record.messages.length-8}</p>}{record.messages.slice(-8).map(message=><div className={`notebook-inline-message is-${message.role}`} key={message.id}>
              <span className="notebook-message-meta"><MessageIdentity message={message} language={language} pendingProvider={plan?.provider}/></span>
              <Reply text={message.text || (message.status==="pending"?t("正在回答…","Responding…"):t("回复未完成","Incomplete reply"))} language={language}/>
            </div>)}</div>
            <button className="notebook-inline-action" onClick={()=>{setPendingNote(undefined);setNoteFullScreen(false);setNoteFocus(record.noteId?{blockId:block.id,recordId:record.noteId}:null);setSelection({blockId:block.id,recordId:record.id});setChatTab("chat");setChatHidden(false);requestAnimationFrame(()=>input.current?.focus());}}>{t("继续追问","Follow up")}</button>
          </>}
        </div>}
      </section>)}
    </div>;
  }
  function renderBlock(block:LessonBlock,index:number) {
    if (!current) return null;
    const group = block.galleryId ? current.blocks.filter(item=>item.galleryId===block.galleryId && item.resource) : [];
    if (group.length > 1 && group[0].id !== block.id) return null;
    const galleryItems = group.flatMap(item=>item.resource && resourceMap.get(resourceKey(item.resource)) ? [resourceMap.get(resourceKey(item.resource))!] : []);
    // A saved placement can reference an older version no longer in the
    // current attachment list. The native preview validates that placement;
    // a missing list row must not prevent reopening or repairing it.
    const item:ResourceItem|undefined = block.resource && (resourceMap.get(resourceKey(block.resource))??{
      ...block.resource,name:block.title||t("本节资料","Lesson material"),format:"file",status:"attachment",
      removed:false,planning:false,lessonCount:0,segmentCount:0});
    const isGallery = group.length > 1;
    const expanded = focusBlockId === block.id;
    const expandable = block.kind === "link" || block.kind === "resource";
    const {Icon,label}=materialType(block,item,isGallery?group.length:0);
    const groupEnd=isGallery?current.blocks.indexOf(group.at(-1)!):index;
    return <article className={`notebook-cell notebook-cell--${block.kind}${expanded?" notebook-reader-expanded":""}`}
      data-material-format={item?.format}
      onDragOver={event=>{if(dragging)event.preventDefault();}}
      onDrop={event=>{if(dragging){event.preventDefault();move(dragging,index);setDragging(null);}}}>
      <div className="notebook-cell-header">
        <span className="notebook-cell-kind" draggable={!working&&!expanded} title={t('拖动调整资料顺序','Drag to reorder material')}
          onDragStart={event=>{event.dataTransfer.setData('text/plain',block.id);setDragging(block.id);}} onDragEnd={()=>setDragging(null)}><Icon aria-hidden="true"/></span>
        <div className="notebook-material-label">
          <input className="notebook-cell-title" name="block-title" autoComplete="off" aria-label={t("内容块标题","Block title")} value={block.title??""} title={block.title} placeholder={isGallery?t("图片组","Image gallery"):label} maxLength={500} onChange={event=>changeBlock(block.id,value=>({...value,title:event.target.value}))}/>
          <small className="notebook-material-type">{label}</small>
        </div>
        <div className="notebook-cell-actions">
          {expandable && <button title={expanded?t("返回文档","Back to document"):t("放大阅读","Expand reading")} aria-label={expanded?t("返回文档","Back to document"):t("放大阅读","Expand reading")} className="notebook-reader-action" onClick={()=>toggleReader(block.id)}>{expanded?<ArrowLeft/>:<Maximize2/>}</button>}
          {!expanded && <>
            <GameSelect className="notebook-material-menu" value="" valueLabel={t('更多','More')} leadingIcon={<Ellipsis/>} minMenuWidth={162} aria-label={t('资料更多操作','More material actions')} disabled={working||blocked||quizWorking} options={[
              {value:'up',label:t('上移','Move up'),disabled:index===0},
              {value:'down',label:t('下移','Move down'),disabled:groupEnd===current.blocks.length-1},
              {value:'remove',label:t('移除内容块','Remove block')},
            ]} onChange={value=>{if(value==='up')move(block.id,index-1);else if(value==='down')move(block.id,groupEnd+1);else if(value==='remove')setRemoveId(block.id);}}/>
            <button className="notebook-cell-fold" aria-expanded={!block.collapsed} aria-label={block.collapsed?t("展开内容","Expand content"):t("收起内容","Fold content")} title={block.collapsed?t("展开内容","Expand content"):t("收起内容","Fold content")} onClick={()=>changeBlock(block.id,value=>({...value,collapsed:!value.collapsed}))}>{block.collapsed?<ChevronRight/>:<ChevronDown/>}</button>
          </>}
        </div>
      </div>
      {(!block.collapsed||expanded)&&<div className="notebook-cell-content">
        {block.kind==="math"&&<RichEditor value={{type:"doc",content:[{type:"blockMath",attrs:{latex:block.latex??""}},{type:"paragraph"}]}} language={language}
          onChange={value=>changeBlock(block.id,item=>({...item,latex:value.content?.find(part=>part.type==="blockMath")?.attrs?.latex??""}))} onFocus={editor=>focusEditor(block.id,editor)}/>}
        {isGallery?<LessonGallery identity={identity} items={galleryItems} language={language} workspaceRevision={current.revision} expanded={expanded} onQuote={(source,image)=>cite(group.find(value=>value.resource&&resourceKey(value.resource)===resourceKey(image))?.id??block.id,source)}/>
          :block.kind==="resource" ? item?<LessonResource key={resourceKey(item)} identity={identity} item={item} language={language} workspaceRevision={current.revision} onQuote={source=>cite(block.id,source)} webAnnotations={annotationsFor(block)} noteTools={noteToolsFor(block)} expanded={expanded}
              onRefreshSource={()=>updateResourceSource(block.id,item)} refreshDisabled={blocked||working||quizWorking}/>
            :<p className="notebook-muted">{t("资料原件暂不可用，已有笔记和问答仍保留。","The original is unavailable. Notes and questions are retained.")}</p>:null}
        {block.kind==="link"&&block.url&&<LessonWebPage url={block.url} title={block.title} language={language} annotations={annotationsFor(block)} noteTools={noteToolsFor(block)} expanded={expanded} onQuote={source=>cite(block.id,source)}/>}
      </div>}
      {isGallery ? group.map(value=><div key={value.id}>{renderRecords(value)}</div>) : renderRecords(block)}
      <footer className="notebook-cell-footer">
        <button onClick={()=>askAbout(block,group)}><MessageCircle/>{t("提问","Ask")}</button>
        <button onClick={()=>addNote(quote?.blockId && group.some(value=>value.id===quote.blockId)?quote.blockId:block.id)} onMouseDown={event=>event.preventDefault()}><StickyNote/>{t("记笔记","Add note")}</button>
        {block.collapsed&&!expanded&&<small>{t("内容已收起","Content folded")}</small>}
      </footer>
    </article>;
  }
  const provider=PROVIDERS.find(value=>value.id===plan?.provider);
  const contextBlock=noteFocus&&focusedNote?current?.blocks.find(block=>block.id===noteFocus.blockId):activeBlock??(quote&&current?.blocks.find(block=>block.id===quote.blockId))??focusedBlock;
  const contextTitle=noteFocus&&focusedNote?noteName(focusedNote,language):contextBlock?(contextBlock.title||t('本节正文','Lesson text')):t('本节学习','This lesson');
  return (
    <section className="lesson-page notebook-page" data-lesson-theme={theme}>
      <header className="notebook-header">
        <nav className="notebook-navigation" aria-label={t('小节导航','Lesson navigation')}>
          <button className="notebook-home" aria-label={t('返回主页','Home')} title={t('返回主页','Home')} disabled={interactionLocked||importing||quizWorking} onClick={()=>void navigate(onHome)}><House aria-hidden="true"/></button>
          <button
            className="notebook-map-back"
            disabled={interactionLocked||importing||quizWorking}
            onClick={() => void navigate(onMap)}
          >
            <ArrowLeft />
            {t("返回地图", "Back to map")}
          </button>
          <div className="notebook-chapter-path"><span title={chapter.title}>{chapter.title}</span></div>
        </nav>
        <div className="notebook-heading">
          {lessonNumber&&<span className="notebook-section-medallion">{lessonNumber}</span>}
          <h1 title={node.title}>{node.title}</h1>
          <GameButton variant="secondary" className="notebook-header-button notebook-goals-button" leadingIcon={<Target/>}
            aria-haspopup="dialog" aria-expanded={goalsOpen} disabled={interactionLocked}
            onClick={()=>setGoalsOpen(true)}>{t('学习目标','Learning goals')}</GameButton>
        </div>
        <div className="notebook-save">
          <span
            role="status"
            className={`notebook-save-state${store.status==='error'?' notebook-error':''}`}
            title={saveText}
          >
            {store.status==='saved'?<CircleCheck aria-hidden="true"/>:store.status==='saving'||store.status==='loading'?<LoaderCircle className="notebook-spinner" aria-hidden="true"/>:null}<span>{saveText}</span>
          </span>
          <GameButton variant="secondary" className="notebook-header-button notebook-quiz-button" leadingIcon={<ClipboardCheck/>} disabled={interactionLocked || working || quizWorking || importing || !current} onClick={()=>void toggleQuiz()}>
            {quizOpen?t("返回学习","Back to study"):t("本节自测","Self-test")}
          </GameButton>
          <GameButton
            className="notebook-header-button notebook-finish-button" leadingIcon={<Check/>}
            disabled={interactionLocked || working || quizWorking || importing || !current || completed}
            onClick={() => void finishLesson()}
          >
            {completed
              ? t("已完成", "Completed")
              : t("完成本节", "Finish lesson")}
          </GameButton>
        </div>
      </header>
      <div className="notebook-layout" data-chat-hidden={chatHidden||undefined} data-quiz-open={quizOpen||undefined} data-resizing={resizing||undefined} inert={interactionLocked} aria-busy={interactionLocked} style={{"--nb-chat-width":chatWidth===undefined?undefined:`${chatWidth}%`,"--nb-chat-height":`${chatHeight}%`} as CSSProperties}>
        <section className="notebook-paper" aria-label={t("学习文档","Study document")} data-inline-web-paused={dragging || resizing || paperNote || quizOpen ? "true" : undefined}>
          {quizOpen && current && <LessonQuiz node={node} language={language} agentOptions={options} workspace={current} current={()=>store.current.current} update={store.update} flush={store.flush} onBack={()=>setQuizOpen(false)} onBusyChange={setQuizWorking}/>}
          <div className="notebook-toolbar" hidden={quizOpen || !!focusBlockId && !paperNote}>
            {!paperNote&&<GameSelect className="notebook-insert-control" value="" valueLabel={t("插入资料","Insert")} leadingIcon={<Plus/>} minMenuWidth={174} aria-label={t("插入资料","Insert material")} title={t("插入资料","Insert material")} disabled={blocked} options={[
              {value:"image",label:t("图片","Image"),disabled:!list.enabled},
              {value:"gallery",label:t("多幅图片","Multiple images"),disabled:!list.enabled},
              {value:"file",label:t("本地文件","Local files"),disabled:!list.enabled},
              {value:"web",label:t("链接","Link"),disabled:!list.enabled},
              {value:"formula",label:t("公式","Formula")},
              {value:"code",label:t("代码块","Code block")},
            ]} onChange={beginInsert}/>}
            <RichEditorToolbar
              editor={paperNote ? paperEditor : activeEditor?.isDestroyed ? null : activeEditor}
              language={language}
              onInsertFormula={!paperNote && !blocked ? () => beginInsert('formula') : undefined}
              onInsertCode={!paperNote && !blocked ? () => beginInsert('code') : undefined}
              onQuote={text => cite(paperNote?.block.id ?? editorBlock, {quote: text}, !!paperNote)}
            />
            {!paperNote&&<button aria-label={t("将正文记为笔记","Add a note about the text")} title={t("将正文记为笔记","Add a note about the text")} className="notebook-inline-action" disabled={!current?.blocks.length||working} onMouseDown={event=>event.preventDefault()} onClick={noteAboutText}><StickyNote/></button>}
            {!paperNote&&list.enabled&&<button type="button" title={t("管理本节资料","Manage lesson materials")} aria-label={t("管理本节资料","Manage lesson materials")} className="notebook-inline-action" disabled={blocked} onMouseDown={event=>event.preventDefault()} onClick={manageMaterials}><FolderOpen/></button>}
            {!paperNote&&<button title={t("导出全部 Markdown","Export all Markdown")} aria-label={t("导出全部 Markdown","Export all Markdown")} className="notebook-inline-action" disabled={!current} onClick={()=>void exportMarkdown()}><Download/></button>}
            {chatHidden&&<button className="notebook-inline-action" title={t("展开助手","Show assistant")} aria-label={t("展开助手","Show assistant")} onClick={()=>setChatHidden(false)}><PanelRightOpen/></button>}
            <button
              className="notebook-inline-action"
              disabled={!history.length || working}
              title={t("撤销块操作", "Undo block action")}
              aria-label={t("撤销块操作", "Undo block action")}
              onClick={undo}
            >
              <Undo2 />
            </button>
          </div>
          {paperNote && !quizOpen && <div className="notebook-note-desk">
            <header>
              <button className="notebook-inline-action" onClick={()=>{setNoteFullScreen(false);setChatTab("notes");setChatHidden(false);}}>
                <ArrowLeft/>{t("返回文档","Back to document")}
              </button>
              <span>{t("笔记","Note")}</span>
              <button className="notebook-inline-action" disabled={working || !focusedEntry}
                onClick={()=>{if(focusedEntry)void send("rewrite",{blockId:focusedEntry.block.id,record:focusedEntry.record});}}>
                <Sparkles/>{t("请 AI 整理","Ask AI to polish")}
              </button>
            </header>
            {paperNote.record.source && <blockquote>{sourceLabel(paperNote.record.source,language)} {paperNote.record.source.quote}</blockquote>}
            <input className="notebook-note-main-title" placeholder={t("笔记标题", "Note title")} name="note-title"
              autoComplete="off" maxLength={500} value={paperNote.record.title} aria-label={t("笔记标题","Note title")}
              onChange={event=>writeNote({title:event.target.value})}/>
            <RichEditor key={paperNote.record.id} value={paperNote.record.content??blank()} language={language}
              onChange={content=>writeNote({content})} onReady={setPaperEditor}
              onQuote={text=>cite(paperNote.block.id,{quote:text},true)}/>
          </div>}
          <div className={`notebook-scroll${focusBlockId?" notebook-scroll--focus":""}`} ref={readingScroll} hidden={quizOpen||!!paperNote}>
            {focusedBlock&&<header className="notebook-reader-nav">
              <div className="notebook-reader-crumb"><button className="notebook-inline-action" onClick={()=>toggleReader(focusedBlock.id)}><ArrowLeft/>{t("返回文档","Back to document")}</button><ChevronRight/><span>{materialType(focusedBlock,focusedBlock.resource&&resourceMap.get(resourceKey(focusedBlock.resource))).label}</span></div>
              <div className="notebook-reader-title"><h2 title={focusedBlock.title}>{focusedBlock.title||t('资料','Material')}</h2><div>
                <button className="notebook-inline-action" onClick={()=>askAbout(focusedBlock,focusedBlock.galleryId?current?.blocks.filter(block=>block.galleryId===focusedBlock.galleryId):[])}><MessageCircle/>{t('提问','Ask')}</button>
                <button className="notebook-inline-action" onMouseDown={event=>event.preventDefault()} onClick={()=>addNote(quote?.blockId && current?.blocks.some(block=>block.id===quote.blockId && (block.id===focusedBlock.id || block.galleryId && block.galleryId===focusedBlock.galleryId))?quote.blockId:focusedBlock.id)}><StickyNote/>{t("记笔记","Add note")}</button>
                {chatHidden&&<button className="notebook-inline-action" title={t("展开助手","Show assistant")} aria-label={t("展开助手","Show assistant")} onClick={()=>setChatHidden(false)}><PanelRightOpen/></button>}
              </div></div>
            </header>}
            {store.error && (
              <div className="notebook-alert" role="alert">
                <p>
                  {store.error.includes("CONFLICT")
                    ? t(
                        "小节已在其他窗口更新。当前草稿已保留，请先导出再重新打开。",
                        "This lesson changed in another window. Export this draft before reopening.",
                      )
                    : !current ? t('未能打开本节内容，请重试。', 'Could not open this lesson. Try again.') : store.error.includes('TOO_LARGE') ? t('本节内容过多，请先导出草稿，移除部分内容后重新保存。', 'This lesson is too large. Export your draft, remove some content, then save again.') : t(
                        "内容暂未保存，请重试；当前编辑内容仍保留。",
                        "Could not save. Your edits are still here. Try again.",
                      )}
                </p>
                <button onClick={() => {if (current) void store.flush();else store.retryRead();}}>
                  {current ? t("重试保存", "Retry save") : t('重新打开', 'Try again')}
                </button>
                <button onClick={() => downloadDraft(store.current.current)}>
                  {t("导出草稿", "Export draft")}
                </button>
              </div>
            )}
            {!current && store.status === 'loading' && (
              <p className="notebook-loading">
                <LoaderCircle />
                {t("正在打开小节…", "Opening lesson…")}
              </p>
            )}
            {current && <ContinuousLessonEditor ref={canvas} blocks={current.blocks} language={language}
              readOnly={interactionLocked} focusBlockId={focusBlockId}
              onChangeBlocks={update => {setHistory([]);store.update(value=>({...value,blocks:update(value.blocks)}));}}
              onRemoveEmptyTextBlock={removeBlankTextBlock}
              onActiveEditor={focusEditor} onQuote={(blockId,text)=>cite(blockId,{quote:text})}
              renderBlock={renderBlock}
              renderTextRecords={block => block.records.length ? renderRecords(block) : null}/>}
          </div>
        </section>
        <div className="notebook-divider" hidden={chatHidden||quizOpen} role="separator" aria-label={t('调整对话区大小', 'Resize conversation')} aria-orientation={stacked?'horizontal':'vertical'} aria-valuemin={resizeMinimum} aria-valuemax={resizeMaximum} aria-valuenow={Math.round(resizeValue)} tabIndex={0}
          onKeyDown={event=>{
            const grow=stacked?'ArrowUp':'ArrowLeft',shrink=stacked?'ArrowDown':'ArrowRight';
            if([grow,shrink,'Home','End'].includes(event.key)){event.preventDefault();resizeTo(event.key==='Home'?resizeMinimum:event.key==='End'?resizeMaximum:resizeValue+(event.key===grow?2:-2));}
          }}
          onPointerDown={event=>{
            if(event.button!==0||!event.isPrimary)return;
            event.preventDefault();
            const divider=event.currentTarget,bounds=divider.parentElement!.getBoundingClientRect();
            divider.setPointerCapture(event.pointerId);setResizing(true);
            const move=(pointer:PointerEvent)=>resizeTo(stacked?100*(bounds.bottom-pointer.clientY)/bounds.height:100*(bounds.right-pointer.clientX)/bounds.width);
            const done=()=>{divider.removeEventListener('pointermove',move);divider.removeEventListener('lostpointercapture',done);setResizing(false);};
            divider.addEventListener('pointermove',move);divider.addEventListener('lostpointercapture',done);
          }}/>
        <aside
          hidden={chatHidden||quizOpen}
          className="notebook-chat"
          aria-label={t("智能体对话", "Agent conversation")}
        >
          <header className="notebook-chat-heading">
            <div className="notebook-assistant-title">{t("学习助手","Study assistant")}</div>
            <button title={t("智能体设置","Agent settings")} aria-label={t("智能体设置","Agent settings")} {...settingsTrigger("header")}><Settings2/></button>
            <button title={t("收起助手","Hide assistant")} aria-label={t("收起助手","Hide assistant")} onClick={()=>setChatHidden(true)}><PanelRightClose/></button>
          </header>
          <div className="notebook-chat-tabs" role="tablist" aria-label={t("助手视图","Assistant view")}
              onKeyDown={event=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;event.preventDefault();const next=event.key==="Home"?"chat":event.key==="End"?"notes":chatTab==="chat"?"notes":"chat";if(next==="notes")setNoteFullScreen(false);setChatTab(next);document.getElementById(tabId+"-"+next)?.focus();}}>
              <button id={tabId+"-chat"} role="tab" aria-controls={tabId+"-panel-chat"} tabIndex={chatTab==="chat"?0:-1} aria-selected={chatTab==="chat"} onClick={()=>setChatTab("chat")}><MessageCircle/>{t("对话","Chat")}</button>
              <button id={tabId+"-notes"} role="tab" aria-controls={tabId+"-panel-notes"} tabIndex={chatTab==="notes"?0:-1} aria-selected={chatTab==="notes"} onClick={()=>{setNoteFullScreen(false);setChatTab("notes");}}><StickyNote/>{t("笔记","Notes")} <small>{notes.length}</small></button>
          </div>
          <div className="notebook-chat-panel" role="tabpanel" id={tabId+"-panel-"+chatTab} aria-labelledby={tabId+"-"+chatTab}>
          {chatTab==="notes" ? <LessonNotes language={language} notes={notes} active={activeNote} draft={!!pendingNote}
            status={saveText} disabled={blocked} canDelete={canDeleteNote} canAsk={!working}
            onCreate={createFromIndex} onOpen={entry=>{openNote(entry.block.id,entry.record.id);locateNote(entry);}}
            onEdit={writeNote} onBack={closeNote} onDelete={deleteNote}
            onDone={finishNote}
            onLocate={()=>{if(activeNote)locateNote(activeNote);}}
            onExpand={()=>{setNoteFullScreen(true);setChatTab("chat");}}
            onPolish={()=>{if(focusedEntry)void send("rewrite",{blockId:focusedEntry.block.id,record:focusedEntry.record});}}
            onQuote={text=>{if(activeNote)cite(activeNote.block.id,{quote:text},true);}}/> : <>
          <div className="notebook-chat-context">
            <div className="notebook-context-main">
              <span className="notebook-context-icon" aria-hidden="true">{noteFocus?<StickyNote/>:contextBlock?.kind==='resource'||contextBlock?.kind==='link'?<Paperclip/>:<MessageCircle/>}</span>
              <span>
                {noteFocus&&focusedNote ? <small>{t('针对笔记','About note')}</small>
                  : contextBlock&&contextBlock.kind!=='text' ? <small>{t('关联资料','Related material')}</small> : null}
                <strong title={contextTitle}>{contextTitle}</strong>
              </span>
            </div>
            <button disabled={working||!current||importing} onClick={()=>{const id=noteFocus?.blockId??focusBlockId??activeBlock?.id??quote?.blockId??conversationBlock();if(id)newRecord(id,"question",undefined,undefined,noteFocus?.blockId===id?noteFocus.recordId:undefined);}}><Plus/>{t("新提问","New question")}</button>
          </div>
          {otherDrafts.length>0&&<div className="notebook-draft-list"><label htmlFor={tabId+"-drafts"}>{t("未发送草稿","Unsent drafts")} ({otherDrafts.length})</label><GameSelect id={tabId+"-drafts"} value="" valueLabel={t("切换草稿","Switch draft")} aria-label={t("切换到未发送草稿","Switch to unsent draft")} options={otherDrafts.map(([key,value])=>({value:key,label:value.text.trim().slice(0,70)||t('含引用或文件的草稿','Draft with references or files')}))} onChange={key=>{const value=drafts[key];if(!value)return;setPendingNote(undefined);setNoteFullScreen(false);setSelection(value.selection);setNoteFocus(value.noteFocus);setChatTab("chat");setChatHidden(false);requestAnimationFrame(()=>input.current?.focus());}}/></div>}
          <div className="notebook-chat-scroll" ref={chatScroll} onScroll={scroll.onScroll} role="log" aria-label={t('学习对话记录','Lesson conversation')} aria-live="off">
            <div ref={scroll.contentRef} className="notebook-chat-content">
            {(activeRecord?.messages.length??0)>messageLimit&&<button className="notebook-inline-action notebook-earlier" onClick={()=>{const element=chatScroll.current;const oldHeight=element?.scrollHeight??0,oldTop=element?.scrollTop??0;setMessageLimit(value=>value+30);requestAnimationFrame(()=>{if(element)element.scrollTop=oldTop+element.scrollHeight-oldHeight;});}}>{t("查看更早的消息","Earlier messages")} ({(activeRecord?.messages.length??0)-messageLimit})</button>}
            {activeRecord?.source && (
              <blockquote className="notebook-chat-source">
                {activeBlock?.title || t("本节内容", "Lesson content")}{" "}
                {sourceLabel(activeRecord.source, language)}
                {activeRecord.source.quote && (
                  <span>{activeRecord.source.quote}</span>
                )}
              </blockquote>
            )}
            {!!activeRecord?.references?.length&&<div className="notebook-chat-references">{activeRecord.references.map((reference,index)=><span className="notebook-reference" key={index}><Paperclip aria-hidden="true"/>{current?.blocks.find(block=>block.id===reference.blockId)?.title||t('正文引用','Text reference')} {sourceLabel(reference.source,language)}</span>)}</div>}
            {activeRecord?.messages.slice(-messageLimit).map((message) => (
              <div
                className={`notebook-chat-message is-${message.role}`}
                key={message.id}
              >
                <span className="notebook-message-meta">
                  <MessageIdentity message={message} language={language} pendingProvider={plan?.provider}/>
                </span>
                <Reply
                  text={
                    message.text ||
                    (message.status === "pending"
                      ? t("正在思考…", "Thinking…")
                      : t("回复未完成", "Incomplete reply"))
                  }
                  language={language}
                />
                {message.status === "incomplete" && (
                  <small className="notebook-muted">
                    {t("回复未完成 · 已保留", "Incomplete · retained")}
                  </small>
                )}
                {message.role === "assistant" &&
                  message.text &&
                  message.status !== "pending" && (
                    <div className="notebook-message-actions"><button
                      className="notebook-inline-action"
                      onClick={() => {
                        const selected = chatScroll.current?.contains(
                          window.getSelection()?.anchorNode ?? null,
                        )
                          ? window.getSelection()?.toString()
                          : "";
                        newRecord(
                          activeBlock!.id,
                          "note",
                          activeRecord.source,
                          markdownDocument(selected || message.text),
                        );
                        setNotice(
                          t(
                            "已添加到本节笔记。",
                            "Added to lesson notes.",
                          ),
                        );
                      }}
                    >
                      <StickyNote />
                      {t("记为笔记", "Save as note")}
                    </button>
                    <button type="button" className="notebook-inline-action" aria-label={t('复制回复','Copy reply')} title={t('复制回复','Copy reply')} onClick={()=>void copyReply(message.text)}><Copy/></button></div>
                  )}
              </div>
            ))}
            {working && (
              <p className="notebook-loading">
                <LoaderCircle />
                {workingStage}
              </p>
            )}
            </div>
            <svg className="notebook-chat-horizon" viewBox="0 0 440 172" fill="none" stroke="currentColor"
              strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" focusable="false">
              <path d="M0 94l42-14 18 5 35-21 17 8 19-14 24 23 28 9 33 21m-198 6 43-15 36 3 49-24M60 85l20 3 15-24m0 0 8 20 10 2 18-28" opacity=".48"/>
              <path d="M167 128l47-32 19 3 46-48 13 9 16-26 32 34 13 3 16 18 28-10 43 15M233 99l42-22 4-26m13 9 9 7 7-33 13 45 19-11m-65 9 26-10-21 30 19-8 22-10 23 22 25-12"/>
              <path d="M0 99l55 17 32-7 26 8 26-3 55 20 46 3 24 15m176-46-36-8-36 10-9 9-51-7-29 14-37 1-25 12" fill="currentColor" fillOpacity=".035"/>
              <path d="M0 135l54-9 49 15 22-4 33 14 27 2 31 19m224-43-55-11-14 7-38 4-34 16-38 6-27 21" opacity=".68"/>
              <path d="M130 163c52-21 126 13 93-12s104-7 106-44" strokeDasharray="3 5"/>
              <circle cx="329" cy="101" r="4"/><circle cx="329" cy="101" r="1" fill="currentColor"/>
              <circle cx="198" cy="52" r="15"/><path d="M179 45a20 20 0 0 1 36-4m2 18a20 20 0 0 1-35 5M158 58h33m20-5h25m-42 13h29"/>
              <path d="M119 25l1.5 5.5L126 32l-5.5 1.5L119 39l-1.5-5.5L112 32l5.5-1.5ZM368 36v10m-5-5h10M70 49v6m-3-3h6m180-28v6m-3-3h6"/>
            </svg>
          </div>
          <span className="notebook-sr-only" role="status">{working?workingStage:replyAnnouncement}</span>
          {scroll.newContent&&<button className="notebook-chat-new" onClick={scroll.followLatest}><ArrowDown/>{t("查看最新回复","Latest reply")}</button>}
          {chatError && (
            <p className="notebook-chat-error" role="alert">
              {chatError}
            </p>
          )}
          <form
            className="notebook-composer"
            onSubmit={(event) => {
              event.preventDefault();
              if (!ime.current.active()) submitQuestion();
            }}
          >
            {(quote||attachments.length>0)&&<div className="notebook-citations" aria-label={t('待发送引用和文件','References and files to send')}>
            {quote && (
              <div className="notebook-citation">
                <Paperclip aria-hidden="true"/><span title={quote.source.quote}>
                  {current?.blocks.find((block) => block.id === quote.blockId)
                    ?.title || t("引用内容", "Quoted content")}{" "}
                  {sourceLabel(quote.source, language)}
                  {quote.source.quote &&
                    ` · ${quote.source.quote.slice(0, 65)}`}
                </span>
                <button
                  type="button"
                  aria-label={t("移除引用", "Remove quote")}
                  onClick={() => setQuote(null)}
                >
                  <X />
                </button>
              </div>
            )}
            {attachments.map(id=>{const title=current?.blocks.find(block=>block.id===id)?.title||t('文件不可用','Unavailable file');return <div className="notebook-citation" key={id}><File aria-hidden="true"/><span title={title}>{title}</span><button type="button" aria-label={t('移除附件 ','Remove attachment ')+title} onClick={()=>changeDraft({attachments:attachments.filter(value=>value!==id)})}><X/></button></div>;})}
            </div>}
            <textarea
              ref={setQuestionInput}
              name="lesson-question"
              autoComplete="off"
              value={composer}
              placeholder={noteFocus?t("让 AI 帮你修改笔记…","Ask AI to revise the note…"):t("针对资料提问，或继续追问…", "Ask about the material or follow up…")}
              aria-label={t("向智能体提问", "Ask the agent")}
              onChange={(event) => setComposer(event.target.value)}
              onCompositionStart={() => ime.current.start()}
              onCompositionEnd={() => ime.current.end()}
              onKeyUp={(event) => ime.current.keyUp(event.nativeEvent)}
              onBlur={() => ime.current.reset()}
              onKeyDown={(event) => {
                const composing=ime.current.active(event.nativeEvent);
                if (ime.current.keyDown(event.nativeEvent)) {
                  if(event.key==="Enter"&&!composing)event.preventDefault();
                  return;
                }
                if (event.key === "Backspace" && !composer && quote) {
                  event.preventDefault();
                  setQuote(null);
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if(!event.repeat)submitQuestion();
                }
              }}
            />
            <div className="notebook-composer-actions">
              <button type="button" className="notebook-composer-model" title={t('智能体设置','Agent settings')} {...settingsTrigger("composer")}>
                {provider ? <img src={agentAssetRoot+provider.icon} alt=""/> : <Bot aria-hidden="true"/>}
                <strong>{provider?.name??t('选择智能体','Choose agent')}</strong>
                <ChevronDown aria-hidden="true"/>
              </button>
              {list.enabled&&<button type="button" className="notebook-composer-attach" disabled={blocked||working||!list.loaded} title={t('添加文件到提问（也会保存为本节资料）','Attach files to the question and keep them in this lesson')} aria-label={t('添加文件到提问','Attach files to question')} onClick={()=>void chooseMaterials(undefined,true)}>{importing?<LoaderCircle className="notebook-spinner"/>:<Paperclip/>}</button>}
              {working ? (
                <button type="button" className="notebook-send" aria-label={t('停止回答','Stop reply')} title={t('停止回答','Stop reply')} onClick={() => void stop()}>
                  <Square />
                </button>
              ) : (
                <button
                  type="submit"
                  className="notebook-send"
                  aria-label={t("发送", "Send")}
                  title={t('发送（Enter）','Send (Enter)')}
                  disabled={(!composer.trim()&&!attachments.length) || blocked}
                >
                  <Send />
                  <span className="notebook-send-label">{t("发送","Send")}</span>
                </button>
              )}
            </div>
          </form>
          </>}
          </div>
          {chatTab!=="chat"&&<div hidden role="tabpanel" id={tabId+"-panel-chat"} aria-labelledby={tabId+"-chat"}/>}
          {chatTab!=="notes"&&<div hidden role="tabpanel" id={tabId+"-panel-notes"} aria-labelledby={tabId+"-notes"}/>}
          {settingsAnchor && <LessonAgentSettings key={settingsAnchor.origin} id={settingsId} anchor={settingsAnchor}
            plan={plan} language={language} options={options} busy={working || providerBusy}
            onProvider={switchProvider} onOptions={setOptions} onClose={closeSettings}/>}
        </aside>
      </div>
      {goalsOpen&&<Modal title={t('学习目标','Learning goals')} closeLabel={t('关闭','Close')} className="notebook-goals-dialog" focusHeading onClose={()=>setGoalsOpen(false)}>
        <p className="notebook-goals-meta"><Clock3 aria-hidden="true"/><span>{node.estimatedMinutes}{t(' 分钟',' min')}</span><span aria-hidden="true">·</span><span>{node.requirement==='optional'?t('选学','Elective'):t('必学','Required')}</span></p>
        <div className="notebook-goals-body">
          {node.objectives.length===1?<p>{node.objectives[0].description}</p>:<ul>
            {node.objectives.map(goal=><li key={goal.id}>{goal.description}</li>)}
          </ul>}
          {Boolean(node.activities?.length)&&<ol>{node.activities!.map((activity,index)=><li key={index}>{activity}</li>)}</ol>}
          {node.review&&<LegacyLessonContent node={{...node,assessment:undefined}} language={language} collapsible/>}
        </div>
      </Modal>}
      {(notice || error) && (
        <div className="notebook-toast" role={error ? "alert" : "status"}>
          <span>{error || notice}</span>
          {!error && <button
            aria-label={t("关闭提示", "Dismiss")}
            onClick={() => setNotice("")}
          >
            <X />
          </button>}
        </div>
      )}
      {linkOpen&&<Modal title={t('添加网页链接','Add web links')} closeLabel={t('关闭','Close')} className="notebook-link-dialog" busy={importing} explicitClose onClose={()=>{setLinkOpen(false);insertion.current=null;}}>
        <form onSubmit={event=>{event.preventDefault();void addWebLinks();}}>
          <label htmlFor={tabId+'-urls'}>{t('每行一个网页链接','One web link per line')}</label>
          <textarea id={tabId+'-urls'} aria-label={t('网页网址','Web URLs')} value={links} onChange={event=>setLinks(event.target.value)} autoFocus placeholder="https://…" rows={3} maxLength={48_000} readOnly={importing}/>
          {linkError&&<p role="alert" className="notebook-error">{linkError}</p>}
          <div className="confirmation-actions"><GameButton variant="secondary" disabled={importing} onClick={()=>{setLinkOpen(false);insertion.current=null;}}>{t('取消','Cancel')}</GameButton><GameButton type="submit" disabled={importing||!links.trim()}>{importing?t('正在添加…','Adding…'):t('添加链接','Add links')}</GameButton></div>
        </form>
      </Modal>}
      {resourcesOpen && (
        <ResourceDialog
          projectId={projectId}
          language={language}
          list={list}
          scope={{ routeId, nodeId: node.id }}
          inherited={inherited.map((value) => value.item)}
          onChooseLibrary={() => setPickerOpen(true)}
          onClose={() => {
            setResourcesOpen(false);
            void list.refresh().catch(cause=>setNotice(resourceMessage(cause,language))).finally(()=>{insertion.current=null;});
          }}
        />
      )}
      {pickerOpen && (
        <ResourcePicker
          projectId={projectId}
          language={language}
          wholeOnly
          bindings={
            current?.blocks.flatMap((block) =>
              block.resource
                ? [
                    {
                      ...block.resource,
                      kind: "lesson" as const,
                      targetId: node.id,
                      origin: "editor" as const,
                    },
                  ]
                : [],
            ) ?? []
          }
          busy={false}
          onClose={() => {setPickerOpen(false);insertion.current=null;}}
          onAdd={async (item) => {
            const report=await resourceService.attachLesson(projectId, item, {
              routeId,
              nodeId: node.id,
            });
            if(report.unsupportedFiles?.length)throw Error('RESOURCE_UNSUPPORTED_FILE');
            if(report.overLimit)throw Error('RESOURCE_LIMIT');
            if(!report.added&&!report.duplicates)throw Error('RESOURCE_UNAVAILABLE');
            placeMaterials([item],insertion.current);
            insertion.current=null;
            await list.refresh();
            return true;
          }}
        />
      )}
      {removalIds.size>0 && (
        <Modal
          title={t("移除内容块？", "Remove this block?")}
          closeLabel={t("取消", "Cancel")}
          onClose={() => setRemoveId(null)}
        >
          <p>
            {removalIds.size>1?t("将移除整个图片组。","The entire image gallery will be removed."):null}
            {removalHasRecords?t("该内容块及其笔记、问答将从本节文档移除。","This block and its notes and threads will be removed from the lesson document."):
              t("该内容块将从本节文档移除。","This block will be removed from the lesson document.")}
            {t("可撤销内容块操作，原件不会删除。","You can undo the block removal; the original materials are kept.")}
          </p>
          {removalHasDrafts&&<p>{t("此块的未发送草稿将丢弃，其他草稿中相关引用将解除。","Unsent drafts for this block will be discarded and related references in other drafts will be removed.")}</p>}
          <div className="confirmation-actions">
            <GameButton variant="secondary" onClick={() => setRemoveId(null)}>
              {t("取消", "Cancel")}
            </GameButton>
            <GameButton variant="danger" onClick={removeBlock} disabled={blocked||working||quizWorking}>
              {t("确认移除", "Remove")}
            </GameButton>
          </div>
        </Modal>
      )}
      {leave && (
        <Modal
          title={leave.reason==="finish"?t("完成本节？","Finish this lesson?"):t("离开小节？", "Leave this lesson?")}
          closeLabel={t("取消", "Cancel")}
          onClose={() => settleExit(false)}
          explicitClose
        >
          <p>
            {leave.failedSave?t("仍有未保存的学习内容，离开可能导致修改丢失。","Unsaved lesson edits may be lost if you leave."):t("还有未发送的提问，继续将放弃这些草稿。","Continuing will discard unsent question drafts.")}
            {leave.failedSave&&hasDrafts&&t("未发送的问题也将丢失。","Unsent questions will also be lost.")}
          </p>
          <div className="confirmation-actions">
            <GameButton variant="secondary" onClick={() => settleExit(false)}>
              {t("继续编辑", "Keep editing")}
            </GameButton>
            <GameButton
              variant="danger"
              onClick={() => settleExit(true)}
            >
              {leave.reason==="finish"?t("放弃草稿并完成","Discard draft and finish"):t("放弃并离开", "Discard and leave")}
            </GameButton>
          </div>
        </Modal>
      )}
      {proposal && (
        <Modal
          title={t("预览笔记修改", "Preview note changes")}
          closeLabel={t("关闭", "Close")}
          onClose={() => setProposal(null)}
          className="notebook-proposal"
        >
          <h3>{t("修改前", "Before")}</h3>
          <RichEditor readOnly value={proposal.before} language={language} />
          <h3>{t("修改后", "After")}</h3>
          <Reply text={proposal.after} language={language} />
          <div className="confirmation-actions">
            <GameButton variant="secondary" onClick={() => setProposal(null)}>
              {t("取消", "Cancel")}
            </GameButton>
            <GameButton
              onClick={() => {
                const saved = store.current.current?.blocks
                  .find((block) => block.id === proposal.blockId)
                  ?.records.find((record) => record.id === proposal.recordId);
                if (
                  !saved ||
                  JSON.stringify(saved.content ?? blank()) !==
                    JSON.stringify(proposal.before)
                ) {
                  setNotice(
                    t(
                      "笔记已改变，请重新整理。",
                      "The note changed. Ask again.",
                    ),
                  );
                  return;
                }
                remember();
                store.update((value) => ({
                  ...value,
                  blocks: value.blocks.map((block) =>
                    block.id === proposal.blockId
                      ? {
                          ...block,
                          records: block.records.map((record) =>
                            record.id === proposal.recordId
                              ? {
                                  ...record,
                                  content: markdownDocument(proposal.after),
                                }
                              : record,
                          ),
                        }
                      : block,
                  ),
                }));
                setProposal(null);
              }}
            >
              {t("采用修改", "Apply changes")}
            </GameButton>
          </div>
        </Modal>
      )}
    </section>
  );
}
