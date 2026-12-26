import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {build} from 'esbuild';

test('native planning bridge enforces revisions, trusted choices and evidence reuse, preserves drafts and cleans finished jobs',{skip:process.platform!=='darwin',timeout:240_000},async()=>{
  const parent=resolve('tmp/checks/unified-planning-2026-11-04/coordinator');await mkdir(parent,{recursive:true});const dir=await mkdtemp(join(parent,'native-'));
  const planning=join(dir,'planning.js'),route=join(dir,'route.js'),source=join(dir,'main.swift'),binary=join(dir,'verify'),sample=join(dir,'route.json'),fixture=join(dir,'fixture.py');
  await Promise.all([
    build({entryPoints:['packages/domain/planning.mjs'],bundle:true,format:'iife',globalName:'VibePlanning',platform:'neutral',target:'es2022',outfile:planning}),
    build({entryPoints:['packages/domain/route-validation.mjs'],bundle:true,format:'iife',globalName:'VibeRoute',platform:'neutral',target:'es2022',outfile:route}),
    writeFile(sample,await readFile('contracts/examples/route.valid.json'))
  ]);
  await writeFile(fixture,String.raw`import json,sys,time
mode=sys.argv[1]
def emit(value): print(json.dumps(value),flush=True)
for line in sys.stdin:
 m=json.loads(line)
 if m.get('type')=='control_request':
  emit({'type':'control_response','response':{'request_id':m['request_id'],'subtype':'success','response':{'models':[{'id':'buddy-model','name':'Buddy Model','isDefault':True}]}}})
 if m.get('type')=='user':
  ctx=json.loads(m['message']['content'][0]['text'].split('CONTEXT_JSON_DATA:\n',1)[1])
  assert ctx['acceptedAnswers']['goal']['fields']['topic']=='Python data analysis'
  payload=json.dumps({'status':'ok','reply':'CodeBuddy can continue from the answers already saved.','result':{'questionId':ctx['currentQuestion'],'summary':'','fields':{},'evidence':[],'unresolved':['Which Python tasks have you tried?'],'complete':False},'missing':[]})
  emit({'type':'assistant','message':{'content':[{'type':'text','text':payload}]}})
  emit({'type':'result','subtype':'success','is_error':False,'result':payload})
 if m.get('method')=='initialize': emit({'id':0,'result':{}})
 if m.get('method')=='model/list':emit({'id':1,'result':{'data':[{'model':'synthetic','displayName':'Synthetic','isDefault':True,'supportedReasoningEfforts':[{'reasoningEffort':'medium'}]}],'nextCursor':None}})
 if m.get('method')=='thread/start': emit({'id':1,'result':{'thread':{'id':'t'}}})
 if m.get('method')=='turn/start':
  emit({'id':2,'result':{'turn':{'id':'u'}}})
  if mode=='slow': time.sleep(.6)
  ctx=json.loads(m['params']['input'][0]['text'].split('CONTEXT_JSON_DATA:\n',1)[1])
  def interview(reply,result):
   if result.get('complete'):result['consistency']={'status':'consistent','issues':[]}
   return json.dumps({'status':'ok','reply':reply,'result':result,'missing':[]})
  payload=interview('Continue',{'questionId':ctx.get('currentQuestion','goal'),'summary':'','fields':{},'evidence':[],'unresolved':['What outcome?'],'complete':False}) if mode!='invalid' else 'invalid output'
  if mode=='chat':payload='{"reply":"The route prepares data and then explains results.","route":null}'
  if mode in ['add-materials','remove-materials','locked-material']:
   ch=ctx['routeDraft']['chapters'][0]; node=ch['nodes'][0]
   assert ctx['selection']=={'chapterId':ch['id'],'nodeId':node['id']}
   assert all('origin' not in item and 'segments' not in item for item in ctx['materialCatalog'])
   op={'action':'add','kind':'lesson','targetId':node['id']}
   if mode=='add-materials':
    assert not ctx['studiedNodeIds'] and not ctx['materialLinks']
    resource=ctx['materialCatalog'][0]
    assert resource['lessonIds']==[node['id']] and resource['format']=='web'
    file=ctx['messages'][-1]['attachments'][0]
    assert file['name']=='selected.txt'
    operations=[dict(op,action='remove',id=resource['id'],version=resource['version']),
      dict(op,kind='chapter',targetId=ch['id'],id=resource['id'],version=resource['version']),
      dict(op,url='https://example.com/tutorial'),dict(op,attachmentId=file['id'])]
    payload=json.dumps({'reply':'Move the existing resource and add the file and URL.','materialEdits':operations})
   if mode=='remove-materials':
    assert len(ctx['materialLinks'])==3 and len(ctx['materialCatalog'])==3
    old=next(link for link in ctx['materialLinks'] if link['kind']=='lesson')
    edited=ctx['routeDraft'];edited['title']='Combined edit'
    payload=json.dumps({'reply':'Update title and detach.','route':edited,'materialEdits':[dict(op,action='remove',id=old['id'],version=old['version'])]})
   if mode=='locked-material':
    assert node['id'] in ctx['studiedNodeIds']
    payload=json.dumps({'reply':'Try a locked lesson','materialEdits':[dict(op,url='https://example.com/blocked')]})
  if mode=='target':
   ctx=json.loads(m['params']['input'][0]['text'].split('CONTEXT_JSON_DATA:\n',1)[1]);target=ctx['messages'][-1]['target'];ch=next(ch for ch in ctx['routeDraft']['chapters'] if ch['id']==target['chapterId']);assert any(n['id']==target['nodeId'] for n in ch['nodes'])
   payload=json.dumps({'reply':'This lesson is the requested scope.','route':None})
  if mode=='mentions':
   ctx=json.loads(m['params']['input'][0]['text'].split('CONTEXT_JSON_DATA:\n',1)[1]);refs=ctx['references'];mentions=ctx['messages'][-1]['mentions'];assert len(refs)==len(mentions)==2
   ch=ctx['routeDraft']['chapters'][0];node=ch['nodes'][0]
   assert refs[0]['token']=='@第1章' and refs[0]['kind']=='chapter' and refs[0]['content']==ch
   assert refs[1]['token']=='@1.1节' and refs[1]['kind']=='lesson' and refs[1]['content']==node and refs[1]['content']['objectives']==node['objectives']
   payload=json.dumps({'reply':'Both referenced contents were received.','route':None})
  if mode=='invalid-route':payload=json.dumps({'reply':'A proposed revision.','route':{'format':'vibe-improve.route','schemaVersion':2,'chapters':[]}})
  if mode in ['proposal','locked-proposal']:
   edited=ctx['routeDraft'];edited['chapters'][0]['nodes'][0]['title']='Proposed rename '+mode
   payload=json.dumps({'reply':'I propose a new lesson title.','route':edited})
  if mode=='semantic':
   prompt=m['params']['input'][0]['text'];ctx=json.loads(prompt.split('CONTEXT_JSON_DATA:\n',1)[1]);mid=ctx['messages'][-1]['ref']
   assert mid.startswith('U') and all('id' not in item for item in ctx['messages']) and 'currentFields' in ctx and 'acceptedAnswers' in ctx
   payload=interview('Your goal is clear.',{'questionId':'goal','summary':'Learn Python to produce an independent sales report.','fields':{'topic':'Python data analysis','outcome':'Independently produce a sales report'},'evidence':[{'field':field,'messageRef':mid,'proposalRef':None,'quote':'The user chose an independent sales-report task'} for field in ['topic','outcome']],'unresolved':[],'complete':True})
  if mode in ['semantic-shortref','semantic-bad-reference']:
   mid=ctx['messages'][-1]['ref'];proposal=next(m['ref'] for m in reversed(ctx['messages']) if m['role']=='assistant')
   proposal=proposal if mode=='semantic-shortref' else 'A999'
   payload=interview('Please review the goal.',{'questionId':'goal','summary':'Learn Python to produce a sales report.','fields':{'outcome':'Independently produce a sales report'},'evidence':[{'field':'outcome','messageRef':mid,'quote':'SENSITIVE_EXPLANATION','proposalRef':proposal}],'unresolved':[],'complete':True})
  if mode in ['prefill-purpose','prefill-baseline']:
   assert ctx['prefill'] and ctx['messages']==[]
   earlier=ctx['earlierUserMessages']
   assert earlier and all(set(item)=={'ref','questionId','text'} and item['ref'].startswith('B') and item['questionId']=='goal' for item in earlier)
   if mode=='prefill-purpose':
    assert ctx['currentQuestion']=='purpose'
    ref=next(item['ref'] for item in earlier if item['text']=='Learn Python to make sales reports')
    payload=interview('You mentioned making sales reports. Please confirm.',{'questionId':'purpose','summary':'Independently prepare a sales report','fields':{'criteria':'Prepare a sales report independently'},'evidence':[{'field':'criteria','messageRef':ref,'quote':'Earlier goal included making sales reports','proposalRef':None}],'unresolved':[],'complete':True})
   else:
    assert ctx['currentQuestion']=='baseline'
    payload=interview('Which Python tasks have you tried?',{'questionId':'baseline','summary':'','fields':{},'evidence':[],'unresolved':['Which Python tasks have you tried?'],'complete':False,'baselineOptions':['I have never used Python','I have followed a Python tutorial','I can write a basic Python script']})
  emit({'method':'turn/completed','params':{'threadId':'t','turn':{'id':'u','status':'completed','items':[{'type':'agentMessage','text':payload}]}}})
`);
  await writeFile(source,`import Foundation
import CryptoKit
import Darwin
func check(_ value:Bool,_ message:String="check failed",line:Int=#line){if !value{fputs(message+" at line "+String(line)+"\\n",stderr);exit(1)}}
let base=URL(fileURLWithPath:CommandLine.arguments[1]),planningURL=URL(fileURLWithPath:CommandLine.arguments[2]),routeURL=URL(fileURLWithPath:CommandLine.arguments[3]),sampleURL=URL(fileURLWithPath:CommandLine.arguments[4]),fixture=CommandLine.arguments[5]
try FileManager.default.createDirectory(at:base,withIntermediateDirectories:true)
let workspace=base.appendingPathComponent("Workspace"),runtime=try RuntimeDirectory(url:base.appendingPathComponent("Runtime"))
try FileManager.default.createDirectory(at:workspace,withIntermediateDirectories:true)
let manualID="proj_12345678-1234-4234-8234-123456789abc",aiID="proj_12345678-1234-4234-8234-123456789abd",retiredID="proj_12345678-1234-4234-8234-123456789abe"
func workspaceFor(_ id:String)throws->URL{workspace}
let materials=try ResourceLibrary(runtime:runtime,project:{_ in})
let files=try PlanningChatAttachmentStore(runtime:runtime)
let routes=try RoutePreparationStore(runtime:runtime,validatorURL:routeURL,workspace:workspaceFor)
let store=try PlanningStore(runtime:runtime,validatorURL:planningURL,editorMaterials:{id,route,edits,links,write in
 try materials.editorMaterials(id,routeID:route,edits:edits,links:links,commit:write != nil,attachment:{try files.original($0,project:id)},afterCommit:write)
},workspace:workspaceFor)
let agents=try AgentManager(runtime:runtime,resolver:{_ in URL(fileURLWithPath:"/synthetic/cli")},runner:{_,args,_ in
 if args==["auth","status","--json"]{return AgentCommandResult(status:1,text:"{\\"loggedIn\\":false}",diagnostic:"",timedOut:false)}
 return AgentCommandResult(status:0,text:args==["--version"] ? "0.165.0":"Logged in using ChatGPT",diagnostic:"",timedOut:false)
},projectWorkspace:workspaceFor,projectChoice:{id in try store.read(projectID:id)?["agentChoice"] as? String})
var mode="success"
let runner=PlanningAgentManager(agents:agents,idleTimeout:3,prepare:{id in
 guard let provider=try agents.choice(id) as? String else{throw AgentError.unavailable}
 let launch=try AgentSessionLaunch(provider:provider,projectID:id,executable:URL(fileURLWithPath:"/usr/bin/python3"),arguments:[fixture,mode],workspace:workspace,environment:ProcessInfo.processInfo.environment)
 return AgentSessionPreparation(projectID:id,provider:provider,launch:launch)
})
let bridge=PlanningCoordinator(store:store,routes:routes,agents:agents,runner:runner,
 catalog:{try materials.editorCatalog($0,routeID:$1)},attachment:{try files.read($1,project:$0)})
func call(_ action:String,_ id:String,_ extra:[String:Any]=[:])throws->[String:Any]{var value=extra;value["projectId"]=id;guard let result=try bridge.request(action,value:value) as? [String:Any] else{throw PlanningError.invalid};return result}
func rev(_ value:[String:Any])->Int{value["revision"] as! Int}
func awaitJob(_ id:String,_ job:String,_ pollBridge:Bool=true)throws->[String:Any]{
 let deadline=Date().addingTimeInterval(6)
 while Date()<deadline{let value=try pollBridge ? call("planning.state",id,["jobId":job]):runner.state(projectID:id,jobID:job);if value["state"] as? String != "pending"{return value};Thread.sleep(forTimeInterval:0.01)}
 throw PlanningAgentError.timeout
}
do{_ = try call("planning.enter",manualID,["locale":"en","mode":"manual"]);check(false,"unconfirmed choice allowed")}catch PlanningError.incomplete{}
_ = try routes.confirmAgent(projectID:manualID);try agents.save(manualID,choice:"manual")
var manual=try call("planning.enter",manualID,["locale":"en","mode":"manual"])
check(manual["step"] as? String=="editor" && manual["provider"] is NSNull,"no-agent project should remain manual")
let assistedEditorID="proj_12345678-1234-4234-8234-123456789abf"
_ = try routes.confirmAgent(projectID:assistedEditorID)
try agents.save(assistedEditorID,choice:"codex")
var assistedEditor=try call("planning.enter",assistedEditorID,["locale":"en","mode":"manual"])
check(assistedEditor["step"] as? String=="editor" && assistedEditor["provider"] as? String=="codex","manual route lost the project agent")
check((assistedEditor["messages"] as! [Any]).isEmpty && assistedEditor["pending"]==nil && ((assistedEditor["routeDraft"] as! [String:Any])["chapters"] as! [Any]).isEmpty,"manual entry began planning")
assistedEditor=try call("planning.options",assistedEditorID,["options":["model":"synthetic","effort":"medium"],"expectedRevision":rev(assistedEditor)])
let reopenedEditor=try call("planning.enter",assistedEditorID,["locale":"en","mode":"manual"])
check(rev(reopenedEditor)==rev(assistedEditor) && (reopenedEditor["agentOptions"] as? [String:String])?["effort"]=="medium","manual re-entry reset model options")
mode="chat"
let editorQuestion=try call("planning.begin",assistedEditorID,["intent":"edit","text":"How should I start?","expectedRevision":rev(reopenedEditor)])
check(try awaitJob(assistedEditorID,editorQuestion["id"] as! String)["state"] as? String=="completed","empty manual route could not use the editor assistant")
let answeredEditor=try call("planning.read",assistedEditorID)
check((answeredEditor["messages"] as! [[String:Any]]).last?["provider"] as? String=="codex" && answeredEditor["step"] as? String=="editor","assistant reply went to intake")
check(try JSONSerialization.data(withJSONObject:answeredEditor["routeDraft"]!,options:.sortedKeys)==JSONSerialization.data(withJSONObject:reopenedEditor["routeDraft"]!,options:.sortedKeys),"assistant chat changed the manual draft")
mode="success"
var route=try JSONSerialization.jsonObject(with:Data(contentsOf:sampleURL)) as! [String:Any]
route["schemaVersion"]=2;route["id"]=(manual["routeDraft"] as! [String:Any])["id"]
var chapters=route["chapters"] as! [[String:Any]];for index in chapters.indices{chapters[index]["stageGoal"]="Complete this capability milestone"};route["chapters"]=chapters
do {
 let id=assistedEditorID,routeID=(answeredEditor["routeDraft"] as! [String:Any])["id"] as! String
 var draft=route;draft["id"]=routeID;draft["title"]=""
 var state=try call("planning.save",id,["route":draft,"expectedRevision":rev(answeredEditor)])
 let scope=ResourceScope(routeId:routeID,nodeId:"define-a-question")
 let selection=["chapterId":"questions","nodeId":scope.nodeId]
 _ = try materials.addLinks(id,text:"https://example.com/manual",scope:scope)
 let file=base.appendingPathComponent("selected.txt")
 try Data("Synthetic handout".utf8).write(to:file)
 let added=try files.add([file],project:id,retaining:[],editor:true)
 let fileID=(added["attachments"] as! [[String:String]])[0]["id"]!
 func send(_ task:String)throws {
  mode=task
  var request:[String:Any]=["intent":"edit","text":task,"selection":selection,"expectedRevision":rev(state)]
  if task=="add-materials" { request["attachmentIds"]=[fileID] }
  let job=try call("planning.begin",id,request)
  let result=try awaitJob(id,job["id"] as! String)
  check(result["state"] as? String=="completed",task+" "+(result["errorCode"] as? String ?? ""))
  state=try call("planning.read",id)
 }
 func travel(_ action:String)throws{state=try call("planning."+action,id,["expectedRevision":rev(state)])}
 func attached()->Int{PlanningStore.materialLinks(state,routeID:routeID).count}
 do{_ = try call("planning.begin",id,["intent":"edit","text":"bad","selection":["chapterId":"wrong"],"expectedRevision":rev(state)]);check(false,"invalid selection allowed")}catch PlanningError.target{}
 try send("add-materials")
 let proposal=state["proposal"] as! [String:Any]
 check((proposal["materialEdits"] as? [[String:String]])?.count==4 && attached()==0,"missing material-only proposal")
 check(try materials.list(id,scope:nil,all:true).count==1,"preview imported a resource")
 try travel("proposal.discard")
 check(try materials.list(id,scope:scope).count==1,"discard detached the manual attachment")
 try send("add-materials")
 try travel("proposal.apply")
 check(attached()==3 && state["proposal"]==nil,"adoption did not apply all resource changes")
 check(try materials.list(id,scope:scope).isEmpty,"manual attachment was not moved")
 check(try materials.list(id,scope:nil,all:true).count==3,"resources not imported")
 try travel("undo")
 check(attached()==0,"undo left links behind")
 check(try materials.list(id,scope:scope).count==1,"undo failed to restore direct attachment")
 try travel("redo")
 check(attached()==3,"redo failed")
 try send("remove-materials")
 try travel("proposal.apply")
 check(attached()==2 && (state["routeDraft"] as! [String:Any])["title"] as? String=="Combined edit","combined proposal did not apply")
 try travel("undo")
 check(attached()==3 && (state["routeDraft"] as! [String:Any])["title"] as? String=="","combined undo split the proposal")
 mode="success"
}
manual=try call("planning.save",manualID,["route":route,"expectedRevision":rev(manual)])
do{_ = try call("planning.save",manualID,["route":route,"expectedRevision":0]);check(false,"stale save accepted")}catch PlanningError.conflict{}
let learningRoute=manual["routeDraft"] as! [String:Any]
var learningIdentity:[String:Any]=["routeId":learningRoute["id"]!,"routeRevision":rev(learningRoute)]
func progressRevision(_ value:[String:Any])->Int { value["progressRevision"] as! Int }
func start(_ node:String,_ expected:Int)throws->[String:Any]{
 var request=learningIdentity;request["nodeId"]=node;request["progressRevision"]=expected
 return try call("planning.learning.start",manualID,request)
}
func complete(_ node:String,_ expected:Int?=nil)throws->[String]{
 var request=learningIdentity;request["nodeId"]=node
 request["progressRevision"]=try expected ?? progressRevision(call("planning.learning.read",manualID,learningIdentity))
 return try call("planning.learning.complete",manualID,request)["completedNodeIds"] as! [String]
}
func skip(_ node:String,_ reason:String)throws->[String:Any]{
 var request=learningIdentity;request["nodeId"]=node;request["reason"]=reason
 request["progressRevision"]=try progressRevision(call("planning.learning.read",manualID,learningIdentity))
 return try call("planning.learning.skip",manualID,request)
}
do{_ = try complete("define-a-question");check(false,"unconfirmed lesson accepted")}catch PlanningError.conflict{}
do{_ = try start("define-a-question",0);check(false,"unconfirmed lesson started")}catch PlanningError.conflict{}
do{_ = try skip("define-a-question","Already familiar");check(false,"unconfirmed lesson skipped")}catch PlanningError.conflict{}
do{_ = try call("planning.learning.master",manualID,learningIdentity.merging(["nodeId":"define-a-question","progressRevision":0]){_,new in new});check(false,"unconfirmed lesson accepted a mastery mark")}catch PlanningError.conflict{}
manual=try call("planning.confirm",manualID,["expectedRevision":rev(manual)])
do{_ = try complete("interpret-results");check(false,"unfinished prerequisite bypassed")}catch PlanningError.conflict{}
do{_ = try skip("interpret-results","Already familiar");check(false,"locked lesson skipped")}catch PlanningError.conflict{}
do{_ = try skip("define-a-question",String(repeating:"a",count:241));check(false,"long skip reason accepted")}catch PlanningError.invalid{}
let legacyRouteID=learningRoute["id"] as! String
let legacyKey=SHA256.hash(data:Data(legacyRouteID.utf8)).map{String(format:"%02x",$0)}.joined()
let legacyDirectory=try runtime.child("projects").child("learning").child(manualID)
try legacyDirectory.write(legacyKey+".json",data:JSONSerialization.data(withJSONObject:["routeId":legacyRouteID,"completedNodeIds":["archived-lesson"]]))
let skipped=try skip("define-a-question"," Already familiar ")
check(skipped["completedNodeIds"] as? [String]==[],"skip counted as completion")
check(skipped["skippedReasons"] as? [String:String]==["define-a-question":"Already familiar"],"skip reason was not saved")
check(skipped["startedNodeIds"] as? [String]==[] && skipped["recordedNodeCount"] as? Int==2,"skip locked an unstudied lesson or excluded old records")
let repeatSkip=try skip("define-a-question","Another reason")
check(repeatSkip["skippedReasons"] as? [String:String]==["define-a-question":"Already familiar"],"repeat skip replaced the saved reason")
check(progressRevision(repeatSkip)==progressRevision(skipped),"idempotent skip advanced the revision")
check(try store.withRouteReplacementGuard(projectID:manualID){true},"skip locked route replacement")
let learningReopened=try PlanningStore(runtime:runtime,validatorURL:planningURL,workspace:workspaceFor)
let reopenedSkip=try learningReopened.learningProgress(projectID:manualID,routeID:legacyRouteID,revision:rev(learningRoute))
check(reopenedSkip["skippedReasons"] as? [String:String]==["define-a-question":"Already familiar"] && reopenedSkip["masteredNodeIds"] as? [String]==[],"legacy skip or missing mastery field restored incorrectly")
do{_ = try start("interpret-results",progressRevision(reopenedSkip));check(false,"a skipped prerequisite unlocked its dependent")}catch PlanningError.conflict{}
var skippedChapterEdit=learningRoute
var skippedChapters=skippedChapterEdit["chapters"] as! [[String:Any]]
skippedChapters[0]["title"]="Changed unstudied chapter"
skippedChapterEdit["chapters"]=skippedChapters
manual=try call("planning.save",manualID,["route":skippedChapterEdit,"expectedRevision":rev(manual)])
let skipEditedRoute=manual["routeDraft"] as! [String:Any]
learningIdentity["routeRevision"]=rev(skipEditedRoute)
manual=try call("planning.confirm",manualID,["expectedRevision":rev(manual)])
let startedPrerequisite=try start("define-a-question",progressRevision(reopenedSkip))
do{_ = try start("interpret-results",progressRevision(startedPrerequisite));check(false,"a started prerequisite unlocked its dependent before completion")}catch PlanningError.conflict{}
check(try complete("define-a-question",progressRevision(startedPrerequisite))==["define-a-question"],"skipped lesson could not be completed")
let completedPrerequisite=try call("planning.learning.read",manualID,learningIdentity)
do{_ = try complete("interpret-results",progressRevision(completedPrerequisite));check(false,"lesson completed without starting")}catch PlanningError.conflict{}
let started=try start("interpret-results",progressRevision(completedPrerequisite))
check(started["startedNodeIds"] as? [String]==["define-a-question","interpret-results"],"a completed prerequisite did not unlock its dependent lesson")
check(progressRevision(started)==progressRevision(completedPrerequisite)+1,"start did not advance the revision")
check(try progressRevision(start("interpret-results",progressRevision(started)))==progressRevision(started),"idempotent start advanced the revision")
let reopenedStart=try learningReopened.learningProgress(projectID:manualID,routeID:legacyRouteID,revision:rev(skipEditedRoute))
check(reopenedStart["startedNodeIds"] as? [String]==["define-a-question","interpret-results"],"started lesson was lost on reopen")
var protectedEdit=skipEditedRoute
var editedChapters=protectedEdit["chapters"] as! [[String:Any]]
editedChapters[1]["title"]="Changed learned chapter"
protectedEdit["chapters"]=editedChapters
do{_ = try call("planning.save",manualID,["route":protectedEdit,"expectedRevision":rev(manual)]);check(false,"started lesson's chapter was changed")}catch PlanningError.studiedLessonLocked{}
do{_ = try call("planning.undo",manualID,["expectedRevision":rev(manual)]);check(false,"undo removed a started lesson")}catch PlanningError.studiedLessonLocked{}
do{_ = try call("planning.route.reset",manualID,["expectedRevision":rev(manual)]);check(false,"route reset removed a started lesson")}catch PlanningError.studiedLessonLocked{}
var replacementRan=false
do{_ = try store.withRouteReplacementGuard(projectID:manualID){replacementRan=true};check(false,"studied import replacement was accepted")}catch PlanningError.studiedLessonLocked{}
check(!replacementRan,"studied import replacement ran side effects")
var unlockedEdit=skipEditedRoute
unlockedEdit["title"]="Renamed route"
manual=try call("planning.save",manualID,["route":unlockedEdit,"expectedRevision":rev(manual)])
learningIdentity["routeRevision"]=rev(manual["routeDraft"] as! [String:Any])
let draftLearning=try call("planning.learning.read",manualID,learningIdentity)
check(draftLearning["startedNodeIds"] as? [String]==["define-a-question","interpret-results"],"unconfirmed current draft could not report its lock")
do{_ = try complete("interpret-results",progressRevision(draftLearning));check(false,"unconfirmed draft recorded completion")}catch PlanningError.conflict{}
manual=try call("planning.confirm",manualID,["expectedRevision":rev(manual)])
check(try complete("interpret-results",progressRevision(draftLearning))==["define-a-question","interpret-results"],"started lesson did not complete")
check(try complete("define-a-question")==["define-a-question","interpret-results"],"repeat completion was not idempotent")
do{_ = try skip("define-a-question","Already familiar");check(false,"completed lesson was skipped")}catch PlanningError.conflict{}
let savedProgress=try call("planning.learning.read",manualID,learningIdentity)
check(savedProgress["completedNodeIds"] as? [String]==["define-a-question","interpret-results"],"learning progress was lost on reopen")
check((savedProgress["skippedReasons"] as? [String:String])?.isEmpty==true,"completed lesson still shows as skipped")
check(savedProgress["recordedNodeCount"] as? Int==3,"inactive progress record was omitted from reset review")
// New clients omit reasons entirely; the presence of a skip key is the state.
let noReasonID="proj_12345678-1234-4234-8234-123456789abf"
var noReasonPlan=try store.enter(projectID:noReasonID,provider:nil,locale:"en")
var noReasonRoute=route
noReasonRoute["id"]=(noReasonPlan["routeDraft"] as! [String:Any])["id"]
var electiveChapters=noReasonRoute["chapters"] as! [[String:Any]]
var electiveNodes=electiveChapters[0]["nodes"] as! [[String:Any]]
electiveNodes[0]["requirement"]="optional"
electiveChapters[0]["nodes"]=electiveNodes
noReasonRoute["chapters"]=electiveChapters
noReasonPlan=try store.saveEditor(projectID:noReasonID,route:noReasonRoute,expectedRevision:rev(noReasonPlan))
noReasonPlan=try store.confirmRoute(projectID:noReasonID,expectedRevision:rev(noReasonPlan))
let noReasonSavedRoute=noReasonPlan["routeDraft"] as! [String:Any]
let noReasonIdentity:[String:Any]=["routeId":noReasonSavedRoute["id"]!,"routeRevision":rev(noReasonSavedRoute)]
var noReasonRequest=noReasonIdentity
noReasonRequest["nodeId"]="define-a-question";noReasonRequest["progressRevision"]=0
let noReasonSkipped=try call("planning.learning.skip",noReasonID,noReasonRequest)
check(noReasonSkipped["skippedReasons"] as? [String:String]==["define-a-question":""],"no-reason skip invented a reason or was rejected")
let noReasonReopened=try learningReopened.learningProgress(projectID:noReasonID,routeID:noReasonSavedRoute["id"] as! String,revision:rev(noReasonSavedRoute))
check(noReasonReopened["skippedReasons"] as? [String:String]==["define-a-question":""],"empty skip state was lost after reopen")
noReasonRequest["reason"]="";noReasonRequest["progressRevision"]=progressRevision(noReasonSkipped)
let noReasonRepeated=try call("planning.learning.skip",noReasonID,noReasonRequest)
check(progressRevision(noReasonRepeated)==progressRevision(noReasonSkipped),"empty skip was not idempotent")
noReasonRequest.removeValue(forKey:"reason");noReasonRequest["nodeId"]="interpret-results"
do{_ = try call("planning.learning.start",noReasonID,noReasonRequest);check(false,"a skipped elective explicitly set as a prerequisite did not lock its dependent")}catch PlanningError.conflict{}
do{_ = try call("planning.learning.master",noReasonID,noReasonRequest);check(false,"a locked lesson could be marked mastered")}catch PlanningError.conflict{}
noReasonRequest["nodeId"]="define-a-question";noReasonRequest["progressRevision"]=0
do{_ = try call("planning.learning.master",noReasonID,noReasonRequest);check(false,"stale mastery was saved")}catch PlanningError.conflict{}
noReasonRequest["progressRevision"]=progressRevision(noReasonSkipped)
let mastered=try call("planning.learning.master",noReasonID,noReasonRequest)
check(mastered["masteredNodeIds"] as? [String]==["define-a-question"] && mastered["startedNodeIds"] as? [String]==[] && mastered["completedNodeIds"] as? [String]==[],"self-marked mastery was not recorded separately")
check((mastered["skippedReasons"] as? [String:String])?.isEmpty==true && mastered["recordedNodeCount"] as? Int==1,"mastery did not replace the skip record")
noReasonRequest["progressRevision"]=progressRevision(mastered)
check(try progressRevision(call("planning.learning.master",noReasonID,noReasonRequest))==progressRevision(mastered),"repeat mastery advanced revision")
do{_ = try call("planning.learning.skip",noReasonID,noReasonRequest);check(false,"mastered lesson could be skipped")}catch PlanningError.conflict{}
do{_ = try store.withRouteReplacementGuard(projectID:noReasonID){true};check(false,"mastered lesson was not protected against replacement")}catch PlanningError.studiedLessonLocked{}
let reopenedMastered=try learningReopened.learningProgress(projectID:noReasonID,routeID:noReasonSavedRoute["id"] as! String,revision:rev(noReasonSavedRoute))
check(reopenedMastered["masteredNodeIds"] as? [String]==["define-a-question"],"mastery was lost on reopen")
noReasonRequest["nodeId"]="interpret-results"
let noReasonDependent=try call("planning.learning.start",noReasonID,noReasonRequest)
check(noReasonDependent["startedNodeIds"] as? [String]==["interpret-results"],"mastered prerequisite failed to unlock its dependent")
noReasonRequest["nodeId"]="define-a-question";noReasonRequest["progressRevision"]=progressRevision(noReasonDependent)
let noReasonStarted=try call("planning.learning.start",noReasonID,noReasonRequest)
noReasonRequest["progressRevision"]=progressRevision(noReasonStarted)
_ = try call("planning.learning.complete",noReasonID,noReasonRequest)
let noReasonCompleted=try learningReopened.learningProgress(projectID:noReasonID,routeID:noReasonSavedRoute["id"] as! String,revision:rev(noReasonSavedRoute))
check(noReasonCompleted["completedNodeIds"] as? [String]==["define-a-question"] && noReasonCompleted["masteredNodeIds"] as? [String]==[],"full completion did not replace mastery")
noReasonRequest["nodeId"]="interpret-results";noReasonRequest["progressRevision"]=progressRevision(noReasonCompleted)
let masteredDependent=try call("planning.learning.master",noReasonID,noReasonRequest)
let noReasonReset=try call("planning.learning.reset",noReasonID,noReasonIdentity.merging(["progressRevision":progressRevision(masteredDependent)]){_,new in new})
check(noReasonReset["masteredNodeIds"] as? [String]==[] && noReasonReset["recordedNodeCount"] as? Int==0,"reset retained mastery or its progress count")
do{_ = try learningReopened.learningProgress(projectID:manualID,routeID:legacyRouteID,revision:rev(learningRoute));check(false,"stale route revision accepted")}catch PlanningError.conflict{}
var reordered=manual["routeDraft"] as! [String:Any]
reordered["chapters"]=Array((reordered["chapters"] as! [[String:Any]]).reversed())
do{_ = try call("planning.save",manualID,["route":reordered,"expectedRevision":rev(manual)]);check(false,"studied chapters reordered")}catch PlanningError.studiedLessonLocked{}
let legacyStudy=try JSONSerialization.data(withJSONObject:["routeId":legacyRouteID,"completedNodeIds":["define-a-question","archived-lesson"]])
try legacyDirectory.write(legacyKey+".json",data:legacyStudy)
let legacyLocked=try call("planning.learning.read",manualID,learningIdentity)
check(legacyLocked["startedNodeIds"] as? [String]==["define-a-question"] && progressRevision(legacyLocked)==0,"legacy completion did not protect the lesson")
do{_ = try call("planning.save",manualID,["route":learningRoute,"expectedRevision":rev(manual)]);check(false,"save changed a legacy-completed chapter")}catch PlanningError.studiedLessonLocked{}
var resetRequest=learningIdentity
resetRequest["progressRevision"]=progressRevision(savedProgress)
do{_ = try call("planning.learning.reset",manualID,resetRequest);check(false,"stale reset was accepted")}catch PlanningError.conflict{}
resetRequest["progressRevision"]=progressRevision(legacyLocked)
let resetProgress=try call("planning.learning.reset",manualID,resetRequest)
check(resetProgress["recordedNodeCount"] as? Int==0 && progressRevision(resetProgress)==progressRevision(legacyLocked)+1,"reset kept learning records or failed to advance revision")
check(try JSONSerialization.data(withJSONObject:call("planning.read",manualID),options:.sortedKeys)==JSONSerialization.data(withJSONObject:manual,options:.sortedKeys),"learning reset changed route contents")
do{_ = try complete("define-a-question",progressRevision(legacyLocked));check(false,"stale completion recreated progress after reset")}catch PlanningError.conflict{}
do{_ = try complete("define-a-question",progressRevision(resetProgress));check(false,"completion recreated progress without restarting a reset lesson")}catch PlanningError.conflict{}
var omittedRevision=learningIdentity
omittedRevision["nodeId"]="define-a-question"
do{_ = try call("planning.learning.complete",manualID,omittedRevision);check(false,"completion accepted a missing progress revision")}catch PlanningError.invalid{}
manual=try call("planning.save",manualID,["route":reordered,"expectedRevision":rev(manual)])
manual=try call("planning.confirm",manualID,["expectedRevision":rev(manual)])
let movedProgress=try call("planning.learning.read",manualID,["routeId":learningRoute["id"]!,"routeRevision":rev(manual["routeDraft"] as! [String:Any])])
check(movedProgress["completedNodeIds"] as? [String]==[],"reset progress was restored after reordering")
try agents.save(manualID,choice:"codex")
let resumed=try call("planning.enter",manualID,["locale":"zh-CN","mode":"ai"])
check(resumed["step"] as? String=="intake","AI creation did not reopen intake")
check((resumed["routeDraft"] as! [String:Any])["id"] as? String==route["id"] as? String,"resume discarded draft")
let staged=try routes.stage(projectID:manualID,url:sampleURL),routeState=try routes.read(projectID:manualID)
_ = try routes.saveImport(projectID:manualID,importID:staged["importId"] as! String,expectedRevision:rev(routeState))
let unconfirmedImport=try call("planning.enter",manualID,["locale":"en","mode":"import"])
check((unconfirmedImport["routeDraft"] as! [String:Any])["id"] as? String==route["id"] as? String,"unconfirmed replacement occurred")
do{_ = try call("planning.enter",manualID,["locale":"en","mode":"import","expectedRevision":0]);check(false,"stale import allowed")}catch PlanningError.conflict{}
let imported=try call("planning.enter",manualID,["locale":"en","mode":"import","expectedRevision":rev(unconfirmedImport)])
check((imported["routeDraft"] as! [String:Any])["schemaVersion"] as? Int==2);check(imported["importedOriginal"] != nil)
do{_ = try call("planning.confirm",manualID,["expectedRevision":rev(imported)]);check(false,"missing legacy goals confirmed")}catch PlanningError.route{}
mode="chat"
let chatJob=try call("planning.begin",manualID,["intent":"edit","text":"Describe all chapters","expectedRevision":rev(imported)])
check(try awaitJob(manualID,chatJob["id"] as! String)["state"] as? String=="completed","conversation on incomplete import failed")
var chatted=try call("planning.read",manualID)
check(chatted["pending"]==nil && chatted["proposal"]==nil,"conversation left a pending job or fake proposal")
check((chatted["messages"] as! [[String:Any]]).last?["role"] as? String=="assistant","conversation reply not persisted")
check(try JSONSerialization.data(withJSONObject:chatted["routeDraft"]!,options:[.sortedKeys])==JSONSerialization.data(withJSONObject:imported["routeDraft"]!,options:[.sortedKeys]),"conversation changed the original chapters")
let targetChapter=((chatted["routeDraft"] as! [String:Any])["chapters"] as! [[String:Any]])[0],targetNode=(targetChapter["nodes"] as! [[String:Any]])[0]
let target:[String:Any]=["chapterId":targetChapter["id"]!,"nodeId":targetNode["id"]!]
mode="target"
let targetedJob=try call("planning.begin",manualID,["intent":"edit","text":"Explain this lesson","target":target,"expectedRevision":rev(chatted)])
check(try awaitJob(manualID,targetedJob["id"] as! String)["state"] as? String=="completed","target did not reach the agent")
chatted=try call("planning.read",manualID)
check((chatted["messages"] as! [[String:Any]]).contains{($0["target"] as? [String:Any])?["nodeId"] as? String==targetNode["id"] as? String},"target was not persisted")
mode="mentions"
let mentions:[[String:Any]]=[["target":["chapterId":targetChapter["id"]!],"token":"@第1章"],["target":target,"token":"@1.1节"]]
let mentionsJob=try call("planning.begin",manualID,["intent":"edit","text":"Compare @第1章 and @1.1节","mentions":mentions,"expectedRevision":rev(chatted)])
check(try awaitJob(manualID,mentionsJob["id"] as! String)["state"] as? String=="completed","actual multi-reference content did not reach the agent")
chatted=try call("planning.read",manualID)
check((((chatted["messages"] as! [[String:Any]]).dropLast().last)?["mentions"] as? [[String:Any]])?.count==2,"multi-mentions were not persisted")
do{_ = try call("planning.begin",manualID,["intent":"edit","text":"No token","mentions":mentions,"expectedRevision":rev(chatted)]);check(false,"unmentioned references accepted")}catch PlanningError.target{}
do{_ = try call("planning.begin",manualID,["intent":"edit","text":"Bad target","target":["chapterId":"missing"],"expectedRevision":rev(chatted)]);check(false,"invalid target accepted")}catch PlanningError.target{}
var editedRoute=chatted["routeDraft"] as! [String:Any];editedRoute["title"]="History test"
chatted=try call("planning.save",manualID,["route":editedRoute,"expectedRevision":rev(chatted)])
chatted=try call("planning.undo",manualID,["expectedRevision":rev(chatted)])
check((chatted["routeDraft"] as! [String:Any])["title"] as? String != "History test","native undo failed")
chatted=try call("planning.redo",manualID,["expectedRevision":rev(chatted)])
check((chatted["routeDraft"] as! [String:Any])["title"] as? String=="History test","native redo failed")
mode="invalid-route"
let invalidRouteJob=try call("planning.begin",manualID,["intent":"edit","text":"Revise the chapters","expectedRevision":rev(chatted)])
let invalidRouteResult=try awaitJob(manualID,invalidRouteJob["id"] as! String)
check(invalidRouteResult["errorCode"] as? String=="PLANNING_AGENT_RESULT_REJECTED","AI route failure blamed the user's draft")
check(((invalidRouteResult["diagnostic"] as? [String:Any])?["validationIssues"] as? [[String:String]])?.isEmpty==false,"route rejection missing safe field diagnostics")
let afterRejected=try call("planning.read",manualID)
check(afterRejected["pending"]==nil && afterRejected["proposal"]==nil,"invalid AI route left a proposal")
check(try JSONSerialization.data(withJSONObject:afterRejected["routeDraft"]!,options:[.sortedKeys])==JSONSerialization.data(withJSONObject:chatted["routeDraft"]!,options:[.sortedKeys]),"invalid AI result modified the draft")
_ = try routes.confirmAgent(projectID:aiID);try agents.save(aiID,choice:"codex")
var ai=try call("planning.enter",aiID,["locale":"en","mode":"ai"])
let catalog=try call("planning.models",aiID);check((catalog["models"] as! [[String:Any]]).count==1,"bridge model catalog")
ai=try call("planning.options",aiID,["options":["model":"synthetic","effort":"medium"],"expectedRevision":rev(ai)])
let restoredStore=try PlanningStore(runtime:runtime,validatorURL:planningURL,workspace:workspaceFor)
check((try restoredStore.read(projectID:aiID)?["agentOptions"] as? [String:Any])?["effort"] as? String=="medium","native preferences were not persisted")
do{_ = try call("planning.options",aiID,["options":["model":"synthetic","effort":"invented"],"expectedRevision":rev(ai)]);check(false,"unsupported model effort accepted")}catch PlanningAgentError.options{}
do{_ = try call("planning.begin",aiID,["intent":"interview","text":"Learn Python","expectedRevision":rev(ai),"prompt":"untrusted"]);check(false,"custom prompt accepted")}catch PlanningError.invalid{}
do{_ = try call("planning.begin",aiID,["intent":"interview","expectedRevision":rev(ai)]);check(false,"empty context started automatic prefill")}catch PlanningError.incomplete{}
do{_ = try call("planning.begin",aiID,["intent":"generate","expectedRevision":rev(ai)]);check(false,"incomplete interview generated")}catch PlanningError.incomplete{}
mode="invalid"
let failed=try call("planning.begin",aiID,["intent":"interview","text":"Learn Python","expectedRevision":rev(ai)]),failedID=failed["id"] as! String
check(try awaitJob(aiID,failedID)["state"] as? String=="failed")
ai=try call("planning.read",aiID);check(ai["pending"]==nil);check((ai["messages"] as! [[String:Any]]).count==1)
do{_ = try call("planning.focus",aiID,["questionId":"goal","expectedRevision":0]);check(false,"stale revision accepted")}catch PlanningError.conflict{}
mode="slow"
let cancelled=try call("planning.begin",aiID,["intent":"interview","text":"Cancel this question","expectedRevision":rev(ai)])
_ = try call("planning.cancel",aiID,["jobId":cancelled["id"] as! String])
Thread.sleep(forTimeInterval:0.8);ai=try call("planning.read",aiID);check(ai["pending"]==nil);check((ai["messages"] as! [[String:Any]]).count==2)
mode="success"
let success=try call("planning.begin",aiID,["intent":"interview","text":"I will make a report","expectedRevision":rev(ai)])
check(try awaitJob(aiID,success["id"] as! String,false)["state"] as? String=="completed")
ai=try call("planning.read",aiID);mode="semantic"
let judgedJob=try call("planning.begin",aiID,["intent":"interview","text":"Learn Python to make sales reports","expectedRevision":rev(ai)])
check(try awaitJob(aiID,judgedJob["id"] as! String)["state"] as? String=="completed","AI summaries were rejected")
ai=try call("planning.read",aiID)
check((ai["questions"] as! [[String:Any]])[0]["status"] as? String=="awaiting-confirmation","answer did not await user review")
let referencedAssistant=(ai["messages"] as! [[String:Any]]).last!["id"] as! String
mode="semantic-shortref"
let aliasJob=try call("planning.begin",aiID,["intent":"interview","text":"Yes, use that report","expectedRevision":rev(ai)])
check(try awaitJob(aiID,aliasJob["id"] as! String)["state"] as? String=="completed","short suggestion reference was not resolved")
ai=try call("planning.read",aiID)
let evidence=(ai["questions"] as! [[String:Any]])[0]["evidence"] as! [[String:Any]]
check(evidence.first{$0["field"] as? String=="outcome"}?["proposalMessageId"] as? String==referencedAssistant,"canonical message ID not saved")
mode="semantic-bad-reference"
let badReference=try call("planning.begin",aiID,["intent":"interview","text":"Continue with the same result","expectedRevision":rev(ai)])
let badReferenceResult=try awaitJob(aiID,badReference["id"] as! String)
check(badReferenceResult["errorCode"] as? String=="PLANNING_EVIDENCE_INVALID","unknown suggestion was accepted")
check(!String(describing:badReferenceResult["diagnostic"]!).contains("SENSITIVE"),"reference diagnostics exposed answer text")
ai=try call("planning.read",aiID);check(ai["pending"]==nil,"failed reference kept active request")
mode="semantic-shortref"
let retriedReference=try call("planning.begin",aiID,["intent":"interview","text":"Yes, use that report","expectedRevision":rev(ai)])
check(try awaitJob(aiID,retriedReference["id"] as! String)["state"] as? String=="completed","reference failure blocked a later answer")
ai=try call("planning.read",aiID)
let summary=(ai["questions"] as! [[String:Any]])[0]["answerProposal"] as! [String:Any]
ai=try call("planning.answer.accept",aiID,["questionId":"goal","messageId":summary["messageId"] as! String,"expectedRevision":rev(ai)])
check((ai["questions"] as! [[String:Any]])[0]["status"] as? String=="complete")
check(ai["currentQuestion"] as? String=="purpose","question did not advance")
let adoptedGoal=(ai["questions"] as! [[String:Any]])[0]["acceptedSnapshot"] as! [String:Any]
let sourceMessage=(ai["messages"] as! [[String:Any]]).first{$0["text"] as? String=="Learn Python to make sales reports"}!["id"] as! String
mode="prefill-purpose"
let purposePrefill=try call("planning.begin",aiID,["intent":"interview","expectedRevision":rev(ai)])
check(try awaitJob(aiID,purposePrefill["id"] as! String)["state"] as? String=="completed","prefill rejected a valid earlier user reference")
ai=try call("planning.read",aiID)
let prefilledPurpose=(ai["questions"] as! [[String:Any]])[1]
check(prefilledPurpose["status"] as? String=="awaiting-confirmation" && prefilledPurpose["acceptedSnapshot"]==nil,"prefill skipped user review")
let purposeEvidence=(prefilledPurpose["evidence"] as! [[String:Any]])[0]
check(purposeEvidence["messageId"] as? String==sourceMessage && purposeEvidence["reusedFrom"] as? String=="goal","prefill did not persist the original message and question")
let purposeTurns=(ai["messages"] as! [[String:Any]]).filter{$0["questionId"] as? String=="purpose"}
check(purposeTurns.count==1 && purposeTurns[0]["role"] as? String=="assistant","prefill fabricated a user reply")
let prefilledProposal=prefilledPurpose["answerProposal"] as! [String:Any]
ai=try call("planning.answer.accept",aiID,["questionId":"purpose","messageId":prefilledProposal["messageId"] as! String,"expectedRevision":rev(ai)])
check(ai["currentQuestion"] as? String=="baseline","prefill confirmation did not advance")
mode="prefill-baseline"
let baselinePrefill=try call("planning.begin",aiID,["intent":"interview","expectedRevision":rev(ai)])
check(try awaitJob(aiID,baselinePrefill["id"] as! String)["state"] as? String=="completed","baseline prefill did not finish")
ai=try call("planning.read",aiID)
let prefilledBaseline=(ai["questions"] as! [[String:Any]])[2]
check(prefilledBaseline["status"] as? String=="needs-detail" && (prefilledBaseline["baselineOptions"] as? [String])?.count==3,"baseline choices were not saved as suggestions")
let beforeSwitch=rev(ai)
do{_ = try call("planning.provider",aiID,["provider":"codebuddy","expectedRevision":0]);check(false,"stale provider switch accepted")}catch PlanningError.conflict{}
do{_ = try call("planning.provider",aiID,["provider":"claude-code","expectedRevision":beforeSwitch]);check(false,"signed-out provider selected")}catch AgentError.auth{}
do{_ = try call("planning.provider",aiID,["provider":"qoder","expectedRevision":beforeSwitch]);check(false,"unsupported CLI selected")}catch PlanningAgentError.unsupported{}
check(try agents.choice(aiID) as? String=="codex" && rev(call("planning.read",aiID))==beforeSwitch,"failed provider selection changed the project")
let savedQuestions=try JSONSerialization.data(withJSONObject:ai["questions"]!,options:.sortedKeys)
let savedMessages=try JSONSerialization.data(withJSONObject:ai["messages"]!,options:.sortedKeys)
ai=try call("planning.provider",aiID,["provider":"codebuddy","expectedRevision":beforeSwitch])
check(ai["step"] as? String=="intake" && ai["provider"] as? String=="codebuddy" && ai["agentOptions"]==nil,"switch reset intake or retained incompatible options")
check(try JSONSerialization.data(withJSONObject:ai["questions"]!,options:.sortedKeys)==savedQuestions,"switch changed answers")
check(try JSONSerialization.data(withJSONObject:ai["messages"]!,options:.sortedKeys)==savedMessages,"switch changed old messages")
check(try agents.choice(aiID) as? String=="codebuddy" && agents.choice(manualID) as? String=="codex","switch did not persist at project scope")
let buddyCatalog=try call("planning.models",aiID)
check(buddyCatalog["provider"] as? String=="codebuddy" && (buddyCatalog["models"] as! [[String:Any]]).first?["id"] as? String=="buddy-model","switch kept the old catalog")
let switched=try call("planning.begin",aiID,["intent":"interview","text":"I have followed a tutorial.","expectedRevision":rev(ai)])
check(try awaitJob(aiID,switched["id"] as! String)["state"] as? String=="completed","the new CLI could not use the intake context")
ai=try call("planning.read",aiID)
check((ai["messages"] as! [[String:Any]]).last?["provider"] as? String=="codebuddy","new answer lacked provider attribution")
ai=try call("planning.answer.reset",aiID,["questionId":"purpose","expectedRevision":rev(ai)])
check(ai["currentQuestion"] as? String=="purpose" && (ai["questions"] as! [[String:Any]])[1]["status"] as? String=="current","cascade did not select requested question")
check(try JSONSerialization.data(withJSONObject:(ai["questions"] as! [[String:Any]])[0]["acceptedSnapshot"]!,options:.sortedKeys)==JSONSerialization.data(withJSONObject:adoptedGoal,options:.sortedKeys),"cascade changed an earlier answer")
check((ai["questions"] as! [[String:Any]]).dropFirst().allSatisfy{($0["fields"] as! [String:Any]).isEmpty && $0["acceptedSnapshot"]==nil},"cascade retained a later answer")
check((ai["questions"] as! [[String:Any]])[2]["baselineOptions"]==nil,"cascade retained stale baseline choices")
do{_ = try call("planning.answer.reset",aiID,["questionId":"goal","expectedRevision":0]);check(false,"stale cascade allowed")}catch PlanningError.conflict{}
let cold=try PlanningStore(runtime:runtime,validatorURL:planningURL,workspace:workspaceFor).read(projectID:aiID)!
check((cold["questions"] as! [[String:Any]])[0]["status"] as? String=="complete","AI completion did not survive restart")
let beforeRestart=rev(ai)
ai=try call("planning.intake.restart",aiID,["expectedRevision":beforeRestart])
check(ai["currentQuestion"] as? String=="goal" && (ai["messages"] as! [[String:Any]]).isEmpty,"restart bridge did not clear interview")
check((ai["questions"] as! [[String:Any]]).allSatisfy{($0["fields"] as! [String:Any]).isEmpty && $0["acceptedSnapshot"]==nil && $0["answerProposal"]==nil},"restart kept old answers")
do{_ = try call("planning.intake.restart",aiID,["expectedRevision":beforeRestart]);check(false,"stale restart allowed")}catch PlanningError.conflict{}
do{_ = try call("planning.answer.accept",aiID,["questionId":"goal","messageId":summary["messageId"] as! String,"expectedRevision":rev(ai)]);check(false,"cleared summary could be adopted")}catch PlanningError.conflict{}
let resetCold=try PlanningStore(runtime:runtime,validatorURL:planningURL,workspace:workspaceFor).read(projectID:aiID)!
check((resetCold["messages"] as! [[String:Any]]).isEmpty && resetCold["currentQuestion"] as? String=="goal","restart was not persisted")
_ = try routes.confirmAgent(projectID:retiredID);try agents.save(retiredID,choice:"codex")
let retired=try call("planning.enter",retiredID,["locale":"en","mode":"ai"])
mode="invalid"
let abandoned=try call("planning.begin",retiredID,["intent":"interview","text":"Retire this failed job","expectedRevision":rev(retired)])
check(try awaitJob(retiredID,abandoned["id"] as! String,false)["state"] as? String=="failed")
mode="success"
for n in 0..<34 {
 let id=String(format:"proj_22345678-1234-4234-8234-%012x",n)
 _ = try routes.confirmAgent(projectID:id);try agents.save(id,choice:"codex")
 let state=try call("planning.enter",id,["locale":"en","mode":"ai"])
 let job=try call("planning.begin",id,["intent":"interview","text":"Question","expectedRevision":rev(state)])
 check(try awaitJob(id,job["id"] as! String,false)["state"] as? String=="completed")
}
check(try call("planning.read",aiID)["pending"]==nil,"retired completed job blocked read")
check(try call("planning.read",retiredID)["pending"]==nil,"retired failed job blocked read")
let after=try call("planning.read",manualID);check((after["routeDraft"] as! [String:Any])["id"] as? String==(imported["routeDraft"] as! [String:Any])["id"] as? String)
let oldRevision=rev(after)
do{_ = try call("planning.import.remove",manualID,["expectedRouteRevision":0,"expectedPlanningRevision":oldRevision]);check(false,"stale route delete allowed")}catch RoutePreparationError.conflict{}
check((try store.read(projectID:manualID))?["importedOriginal"] != nil)
let latestRoute=try routes.read(projectID:manualID)
_ = try call("planning.import.remove",manualID,["expectedRouteRevision":rev(latestRoute),"expectedPlanningRevision":oldRevision])
let cleared=try call("planning.read",manualID)
check(cleared["importedOriginal"]==nil && cleared["routeDraft"]==nil,"deleted import still present")
check((try routes.read(projectID:manualID))["routeDraft"]==nil)
let reloaded=try PlanningStore(runtime:runtime,validatorURL:planningURL,workspace:workspaceFor).read(projectID:manualID)!
check(reloaded["importedOriginal"]==nil,"deleted import returned on restart")
let stagedAgain=try routes.stage(projectID:manualID,url:sampleURL),beforeAgain=try routes.read(projectID:manualID)
_ = try routes.saveImport(projectID:manualID,importID:stagedAgain["importId"] as! String,expectedRevision:rev(beforeAgain))
var unusedImport=route
unusedImport["id"]="route-unused-import"
_ = try store.importRoute(projectID:manualID,route:unusedImport,expectedRevision:rev(cleared))
let preparedAgain=try routes.read(projectID:manualID)
_ = try routes.removeImport(projectID:manualID,expectedRevision:rev(preparedAgain))
let reconciled=try call("planning.read",manualID)
check(reconciled["importedOriginal"]==nil && reconciled["routeDraft"]==nil,"partial delete resurrected route")
var learnedImport=route
learnedImport["id"]="route-learned-import"
let preparedLearned=try routes.read(projectID:manualID)
let stageLearned=try routes.stage(projectID:manualID,url:sampleURL)
_ = try routes.saveImport(projectID:manualID,importID:stageLearned["importId"] as! String,expectedRevision:rev(preparedLearned))
var learned=try store.importRoute(projectID:manualID,route:learnedImport,expectedRevision:rev(reconciled))
mode="proposal"
let initialProposal=try call("planning.begin",manualID,["intent":"edit","text":"Suggest a rename","expectedRevision":rev(learned)])
check(try awaitJob(manualID,initialProposal["id"] as! String)["state"] as? String=="completed","unlocked lesson proposal was rejected")
learned=try call("planning.read",manualID)
check(learned["proposal"] != nil,"proposal was not stored")
learned=try call("planning.confirm",manualID,["expectedRevision":rev(learned)])
let learnedRoute=learned["routeDraft"] as! [String:Any]
let learnedIdentity:[String:Any]=["routeId":learnedRoute["id"]!,"routeRevision":rev(learnedRoute)]
let startLearned=try call("planning.learning.start",manualID,learnedIdentity.merging(["nodeId":"define-a-question","progressRevision":0]){_,new in new})
mode="chat"
let studyChat=try call("planning.begin",manualID,["intent":"edit","text":"Explain the proposal","expectedRevision":rev(learned)])
check(try awaitJob(manualID,studyChat["id"] as! String)["state"] as? String=="completed","an old blocked proposal prevented ordinary chat")
learned=try call("planning.read",manualID)
do{_ = try call("planning.proposal.apply",manualID,["expectedRevision":rev(learned)]);check(false,"a proposal from before the lesson started edited it")}catch PlanningError.studiedLessonLocked{}
mode="locked-proposal"
let blockedProposal=try call("planning.begin",manualID,["intent":"edit","text":"Change the lesson now","expectedRevision":rev(learned)])
check(try awaitJob(manualID,blockedProposal["id"] as! String)["errorCode"] as? String=="PLANNING_STUDIED_LESSON_LOCKED","AI could propose a change to a started lesson")
learned=try call("planning.read",manualID)
mode="locked-material"
let lockedMaterial=try call("planning.begin",manualID,["intent":"edit","text":"Attach to this lesson","selection":["chapterId":"questions","nodeId":"define-a-question"],"expectedRevision":rev(learned)])
check(try awaitJob(manualID,lockedMaterial["id"] as! String)["errorCode"] as? String=="PLANNING_STUDIED_LESSON_LOCKED","AI could attach to a studied lesson")
learned=try call("planning.read",manualID)
mode="locked-proposal"
let learnedPreparation=try routes.read(projectID:manualID)
do{_ = try call("planning.import.remove",manualID,["expectedRouteRevision":rev(learnedPreparation),"expectedPlanningRevision":rev(learned)]);check(false,"studied imported route was removed")}catch PlanningError.studiedLessonLocked{}
check(rev(try routes.read(projectID:manualID))==rev(learnedPreparation),"a denied import removal modified route preparation")
let pendingEdit=try store.appendUser(projectID:manualID,text:"Test pending reset",messageID:"pending-reset-msg",requestID:"pending-reset-req",expectedRevision:rev(learned))
do{_ = try call("planning.provider",manualID,["provider":"codebuddy","expectedRevision":rev(pendingEdit)]);check(false,"switch interrupted an editor request")}catch AgentError.busy{}
let resetLearnedRequest=learnedIdentity.merging(["progressRevision":progressRevision(startLearned)]){_,new in new}
do{_ = try call("planning.learning.reset",manualID,resetLearnedRequest);check(false,"reset ran while AI had an active request")}catch PlanningError.busy{}
learned=try store.cancel(projectID:manualID,requestID:"pending-reset-req",expectedRevision:rev(pendingEdit))
_ = try routes.removeImport(projectID:manualID,expectedRevision:rev(learnedPreparation))
check((try call("planning.read",manualID))["routeDraft"] != nil,"legacy partial removal discarded a studied route")
_ = try call("planning.learning.reset",manualID,resetLearnedRequest)
check((try call("planning.read",manualID))["routeDraft"] != nil,"learning reset discarded an imported route with missing preparation")
let beforeEditorSwitch=try call("planning.read",manualID)
let routeBytes=try JSONSerialization.data(withJSONObject:beforeEditorSwitch["routeDraft"]!,options:.sortedKeys)
let editorSwitched=try call("planning.provider",manualID,["provider":"codebuddy","expectedRevision":rev(beforeEditorSwitch)])
check(editorSwitched["step"] as? String=="editor" && editorSwitched["confirmedRevision"] as? Int==beforeEditorSwitch["confirmedRevision"] as? Int,"editor switch invalidated route confirmation")
check(try JSONSerialization.data(withJSONObject:editorSwitched["routeDraft"]!,options:.sortedKeys)==routeBytes,"editor switch changed the route")
let manualEntry=try call("planning.enter",manualID,["locale":"en","mode":"manual"])
check(try manualEntry["provider"] as? String=="codebuddy" && agents.choice(manualID) as? String=="codebuddy" && rev(manualEntry)==rev(editorSwitched),"manual entry lost the editor agent")
let legacyManual=try store.setProvider(projectID:manualID,provider:nil,expectedRevision:rev(manualEntry))
let restoredEditor=try call("planning.enter",manualID,["locale":"en","mode":"manual","expectedRevision":rev(legacyManual)])
check(restoredEditor["provider"] as? String=="codebuddy" && restoredEditor["step"] as? String=="editor","legacy manual draft did not restore the saved agent")
check(try JSONSerialization.data(withJSONObject:restoredEditor["routeDraft"]!,options:.sortedKeys)==routeBytes,"agent restoration changed the route")
try bridge.saveProjectAgent(manualID,choice:"manual")
check(try agents.choice(manualID) as? String=="manual","original agent selection screen could not replace an inline choice")
runner.shutdown();print("PASS native planning coordinator revisions, trusted choices, resume, import, cancellation, failure and job retirement")
`);
  const native=['RuntimeDirectory','AgentManager','CodeBuddyAdapter','RoutePreparationStore','PlanningStore','PlanningPromptPackResources','PlanningPromptPack','PlanningAgent','PlanningGeneration','PlanningCoordinator','ResourceLibrary','ResourceExtractors','ResourceMedia','PublicResourceWeb','ResourceWhisper','PlanningChatAttachmentStore'];
  const result=spawnSync('/usr/bin/swiftc',['-module-cache-path','tmp/cache/swift','-framework','JavaScriptCore',...native.map(file=>'apps/macos/'+file+'.swift'),source,'-o',binary],{encoding:'utf8',timeout:210_000});
  assert.equal(result.status,0,result.stderr);
  const run=spawnSync(binary,[join(dir,'Data'),planning,route,sample,fixture],{encoding:'utf8',timeout:30_000});
  assert.equal(run.status,0,run.stderr+run.stdout);assert.match(run.stdout,/PASS native planning coordinator/);
  assert.deepEqual(await readdir(join(dir,'Data/Workspace')),[]);
  assert.equal(await readFile(sample,'utf8'),await readFile('contracts/examples/route.valid.json','utf8'));
});
