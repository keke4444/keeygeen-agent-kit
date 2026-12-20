import fs from 'node:fs';
import path from 'node:path';
export const NATIVE_PROVIDER='keeygeen-native';
// Keep route identifiers only. Provider credentials and backend prompts never belong here.
export function routeSelection(value){
 if(!value||typeof value.provider!=='string'||!value.provider.trim()||typeof value.model!=='string'||!value.model.trim())return null;
 return {provider:value.provider,model:value.model,...typeof value.reasoningEffort==='string'?{reasoningEffort:value.reasoningEffort}:{}};
}
export function externalSelection(value){const selected=routeSelection(value);return selected?.provider!==NATIVE_PROVIDER?selected:null;}
const BILLING=/AUTH|billing|insufficient|balance|quota|402|403/i;
/** True when the session's most recent finished turn died on a billing/auth error. */
export function billingBlocked(session){
 for(const event of [...(session?.snapshotEvents?.()||[])].reverse()){
  if(event?.type!=='turn/end')continue;
  const reason=event.data?.reason;
  return reason?.kind==='error'&&BILLING.test(String(reason?.error?.code||'')+' '+String(reason?.error?.message||''));
 }
 return false;
}
function eventSelection(event){
 if(event.type==='model/selection')return routeSelection(event.data);
 if(event.type==='request/header'){
  const header=event.data?.header,selected=routeSelection(header?.config);
  if(selected&&header?.adapterDefaults?.reasoningEffort===true)delete selected.reasoningEffort;
  return selected;
 }
 return null;
}
export function latestSelection(session,defaults){
 for(const event of [...(session?.snapshotEvents()||[])].reverse()){const selected=eventSelection(event);if(selected)return selected;}
 return routeSelection(defaults);
}
export class CoordinatorModels{
 constructor(directory){
  this.file=path.join(directory,'coordinator-model.json');this.selection=null;
  if(fs.existsSync(this.file)){
   try{this.selection=externalSelection(JSON.parse(fs.readFileSync(this.file,'utf8')).selection);}catch{/* A broken hint must never produce a native fallback. */}
  }
 }
 remember(value){
  const selected=externalSelection(value);if(!selected||JSON.stringify(selected)===JSON.stringify(this.selection))return;
  const temp=this.file+'.tmp';fs.writeFileSync(temp,JSON.stringify({version:1,selection:selected},null,2)+'\n',{mode:0o600});fs.renameSync(temp,this.file);this.selection=selected;
 }
 resolve(session,defaults){
  // Restore this conversation's own model before consulting shared defaults.
  for(const event of [...(session?.snapshotEvents()||[])].reverse()){
   const selected=externalSelection(eventSelection(event));if(selected)return selected;
  }
  return externalSelection(defaults)||this.selection;
 }
 apply(config,session,defaults){
  if(externalSelection(config)){this.remember(config);return config;}
  const selected=this.resolve(session,defaults);if(!selected)return null;
  const {provider,model,reasoningEffort,...rest}=config;
  return {...rest,...selected};
 }
}
